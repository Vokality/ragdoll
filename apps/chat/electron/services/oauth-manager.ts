import {
  z,
  type HostOAuthCapability,
  type OAuthConfig,
  type OAuthState,
  type OAuthTokens,
  type HostTimersCapability,
} from "@vokality/ragdoll-extensions";
import type {
  OAuthCallbackResult,
  OAuthRedirectService,
  OAuthRedirectSession,
} from "./oauth-loopback-service.js";
import type { ServiceLogger } from "./service-logger.js";

const TOKEN_EXPIRY_SKEW_MS = 60 * 1000;
const SCHEDULED_REFRESH_LEAD_MS = 5 * 60 * 1000;
const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;
const TOKEN_REQUEST_TIMEOUT_MS = 30_000;

const oauthTokenResponseSchema = z
  .object({
    access_token: z.string().min(1),
    refresh_token: z.string().min(1).optional(),
    expires_in: z.number().positive().optional(),
    scope: z.string().optional(),
    token_type: z.string().optional(),
  })
  .passthrough();

export interface OAuthManagerConfig {
  oauthConfig: OAuthConfig;
  extensionId: string;
  getClientId: () => string;
  redirects: OAuthRedirectService;
  loadTokens: () => Promise<OAuthTokens | null>;
  saveTokens: (tokens: OAuthTokens) => Promise<void>;
  clearTokens: () => Promise<void>;
  openExternal: (url: string) => Promise<void>;
  events: OAuthManagerEventSink;
  fetch: (
    input: string | URL | Request,
    init?: RequestInit,
  ) => Promise<Response>;
  logger: ServiceLogger;
  timers: HostTimersCapability;
  now: () => number;
}

export interface OAuthManagerEventSink {
  connected(): void;
  failed(error: string): void;
}

interface PendingAuthorization {
  session: OAuthRedirectSession;
  state: string;
  verifier: string;
}

type OAuthStateListener = (state: OAuthState) => void;

function generateRandomString(length: number): string {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const values = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(values, (value) => alphabet[value % alphabet.length]).join(
    "",
  );
}

async function generateCodeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  const binary = String.fromCharCode(...new Uint8Array(digest));
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export class OAuthManager implements HostOAuthCapability {
  private tokens: OAuthTokens | null = null;
  private state: OAuthState = {
    status: "disconnected",
    isAuthenticated: false,
  };
  private readonly listeners = new Set<OAuthStateListener>();
  private refreshTimer: unknown | null = null;
  private refreshPromise: Promise<void> | null = null;
  private initializing: Promise<void> | null = null;
  private sessionGeneration = 0;
  private unsubscribeResume: (() => void) | undefined;
  private authorizationCompletion: Promise<void> | null = null;
  private pendingAuthorization: PendingAuthorization | null = null;
  private initialized = false;
  private readonly lifetime = new AbortController();
  private authorizationAttempt: symbol | null = null;

  private readonly config: OAuthManagerConfig;

  constructor(config: OAuthManagerConfig) {
    this.config = config;
    this.unsubscribeResume = config.timers.onResume?.(() => {
      this.handleResume();
    });
  }

  private handleResume(): void {
    if (this.lifetime.signal.aborted || !this.tokens) return;
    if (this.isExpired(this.tokens, TOKEN_EXPIRY_SKEW_MS)) {
      if (this.tokens.refreshToken) {
        void this.refreshAccessToken().catch((error) => {
          this.log("error", "OAuth token refresh on resume failed", error);
        });
      } else {
        this.setState({ status: "expired", isAuthenticated: false });
      }
      return;
    }
    this.scheduleTokenRefresh();
  }

  initialize(): Promise<void> {
    this.lifetime.signal.throwIfAborted();
    if (this.initialized) return this.initializing ?? Promise.resolve();
    this.initialized = true;
    const generation = this.sessionGeneration;

    const task = (async () => {
      try {
        const tokens = await this.config.loadTokens();
        this.lifetime.signal.throwIfAborted();
        if (generation !== this.sessionGeneration) return;
        this.tokens = tokens;
        if (!this.tokens) return;

        if (!this.isExpired(this.tokens)) {
          this.setState({
            status: "connected",
            isAuthenticated: true,
            expiresAt: this.tokens.expiresAt,
            error: undefined,
          });
          this.scheduleTokenRefresh();
          return;
        }

        if (this.tokens.refreshToken) {
          // App startup awaits this method before opening a window, so the
          // network refresh runs behind it. Token requests join the same
          // refresh, and a failure records and announces itself.
          this.setState({ status: "expired", isAuthenticated: false });
          void this.refreshAccessToken().catch(() => undefined);
          return;
        }

        this.setState({ status: "expired", isAuthenticated: false });
      } catch (error) {
        if (
          !this.lifetime.signal.aborted &&
          generation === this.sessionGeneration
        ) {
          this.fail(error);
        }
      }
    })();
    this.initializing = task;
    void task.finally(() => {
      if (this.initializing === task) this.initializing = null;
    });
    return task;
  }

  getState(): OAuthState {
    return { ...this.state };
  }

  subscribe(listener: OAuthStateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async startFlow(): Promise<string> {
    this.lifetime.signal.throwIfAborted();
    const clientId = this.config.getClientId();
    if (!clientId) throw new Error("OAuth client ID is not configured");

    this.cancelPendingAuthorization();
    const attempt = Symbol("authorization");
    this.authorizationAttempt = attempt;
    const session = await this.config.redirects.createSession(
      this.config.extensionId,
      this.config.oauthConfig.callbackPort,
    );
    if (this.authorizationAttempt !== attempt || this.lifetime.signal.aborted) {
      void session.result.catch(() => undefined);
      session.close();
      throw new Error("OAuth authorization was cancelled");
    }
    const transaction: PendingAuthorization = {
      session,
      state: generateRandomString(64),
      verifier: generateRandomString(64),
    };
    this.pendingAuthorization = transaction;
    const completion = this.completeAuthorization(transaction).finally(() => {
      if (this.authorizationCompletion === completion) {
        this.authorizationCompletion = null;
      }
    });
    this.authorizationCompletion = completion;
    void completion.catch((error) => {
      this.log("error", "OAuth authorization completion failed", error);
    });

    let challenge: string;
    try {
      challenge = await generateCodeChallenge(transaction.verifier);
      if (this.pendingAuthorization !== transaction)
        throw new Error("OAuth authorization was cancelled");
    } catch (error) {
      if (this.pendingAuthorization === transaction) {
        this.pendingAuthorization = null;
        transaction.session.close();
        this.fail(error);
      }
      throw error;
    }
    const params = new URLSearchParams({
      ...(this.config.oauthConfig.additionalAuthParams ?? {}),
      client_id: clientId,
      response_type: "code",
      redirect_uri: session.redirectUri,
      scope: this.config.oauthConfig.scopes.join(" "),
      state: transaction.state,
      code_challenge_method: "S256",
      code_challenge: challenge,
    });
    const authorizationUrl = `${this.config.oauthConfig.authorizationUrl}?${params.toString()}`;

    this.setState({
      status: "connecting",
      isAuthenticated: false,
      error: undefined,
    });
    try {
      await this.config.openExternal(authorizationUrl);
      return authorizationUrl;
    } catch (error) {
      if (this.pendingAuthorization === transaction) {
        this.pendingAuthorization = null;
        transaction.session.close();
        this.fail(error);
      }
      throw error;
    }
  }

  async getAccessToken(): Promise<string | null> {
    this.lifetime.signal.throwIfAborted();
    if (!this.tokens?.accessToken) return null;
    if (this.isExpired(this.tokens, TOKEN_EXPIRY_SKEW_MS)) {
      if (!this.tokens.refreshToken) {
        this.setState({ status: "expired", isAuthenticated: false });
        return null;
      }
      await this.refreshAccessToken();
    }
    this.lifetime.signal.throwIfAborted();
    return this.tokens?.accessToken ?? null;
  }

  async disconnect(): Promise<void> {
    this.sessionGeneration += 1;
    this.clearRefreshTimer();
    this.cancelPendingAuthorization();
    await this.initializing?.catch(() => undefined);
    await this.authorizationCompletion?.catch(() => undefined);
    await this.refreshPromise?.catch(() => undefined);
    this.clearRefreshTimer();
    await this.config.clearTokens();
    this.tokens = null;
    this.setState({
      status: "disconnected",
      isAuthenticated: false,
      expiresAt: undefined,
      error: undefined,
    });
  }

  isAuthenticated(): boolean {
    return (
      !this.lifetime.signal.aborted &&
      this.state.isAuthenticated &&
      this.tokens !== null
    );
  }

  destroy(): void {
    this.sessionGeneration += 1;
    this.unsubscribeResume?.();
    this.unsubscribeResume = undefined;
    this.lifetime.abort(new Error("OAuth manager was destroyed"));
    this.clearRefreshTimer();
    this.cancelPendingAuthorization();
    this.listeners.clear();
  }

  private async completeAuthorization(
    transaction: PendingAuthorization,
  ): Promise<void> {
    try {
      const callback = await transaction.session.result;
      if (this.pendingAuthorization !== transaction) return;
      const code = this.validateCallback(callback, transaction.state);
      const tokens = await this.exchangeAuthorizationCode(
        code,
        transaction.verifier,
        transaction.session.redirectUri,
      );
      if (this.pendingAuthorization !== transaction) return;
      await this.config.saveTokens(tokens);
      if (this.pendingAuthorization !== transaction) return;
      this.tokens = tokens;
      this.markConnected();
      this.log("info", "OAuth connected");
      this.pendingAuthorization = null;
      this.config.events.connected();
    } catch (error) {
      if (this.pendingAuthorization !== transaction) return;
      this.pendingAuthorization = null;
      this.fail(error);
    }
  }

  private validateCallback(
    callback: OAuthCallbackResult,
    expectedState: string,
  ): string {
    if (callback.state !== expectedState) {
      throw new Error("OAuth callback state did not match the active flow");
    }
    if (callback.error) {
      throw new Error(`OAuth authorization failed: ${callback.error}`);
    }
    if (!callback.code) {
      throw new Error("OAuth callback is missing an authorization code");
    }
    return callback.code;
  }

  private async exchangeAuthorizationCode(
    code: string,
    verifier: string,
    redirectUri: string,
  ): Promise<OAuthTokens> {
    const response = await this.requestToken({
      ...(this.config.oauthConfig.additionalTokenParams ?? {}),
      client_id: this.getClientId(),
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });
    return this.toTokens(response);
  }

  private refreshAccessToken(): Promise<void> {
    if (this.refreshPromise) return this.refreshPromise;
    const operation = this.performTokenRefresh().finally(() => {
      if (this.refreshPromise === operation) this.refreshPromise = null;
    });
    this.refreshPromise = operation;
    return operation;
  }

  private async performTokenRefresh(): Promise<void> {
    this.lifetime.signal.throwIfAborted();
    const currentTokens = this.tokens;
    const refreshToken = currentTokens?.refreshToken;
    if (!refreshToken) throw new Error("No OAuth refresh token is available");

    try {
      const response = await this.requestToken({
        ...(this.config.oauthConfig.additionalTokenParams ?? {}),
        client_id: this.getClientId(),
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      });
      this.lifetime.signal.throwIfAborted();
      const tokens = this.toTokens(response, currentTokens);
      await this.config.saveTokens(tokens);
      this.lifetime.signal.throwIfAborted();
      this.tokens = tokens;
      this.markConnected();
      this.log("debug", "OAuth access token refreshed");
    } catch (error) {
      if (!this.lifetime.signal.aborted) this.fail(error);
      throw error;
    }
  }

  private async requestToken(
    parameters: Record<string, string>,
  ): Promise<z.infer<typeof oauthTokenResponseSchema>> {
    const response = await this.config.fetch(this.config.oauthConfig.tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(parameters),
      // A token endpoint that accepts the connection and never answers must
      // not hold a login or refresh open indefinitely.
      signal: AbortSignal.any([
        this.lifetime.signal,
        AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
      ]),
    });
    if (!response.ok) {
      throw new Error(
        `OAuth token request failed with status ${response.status}: ${await readOAuthError(response)}`,
      );
    }
    return oauthTokenResponseSchema.parse(await response.json());
  }

  private toTokens(
    response: z.infer<typeof oauthTokenResponseSchema>,
    previous?: OAuthTokens,
  ): OAuthTokens {
    return {
      accessToken: response.access_token,
      refreshToken: response.refresh_token ?? previous?.refreshToken,
      expiresAt: response.expires_in
        ? this.config.now() + response.expires_in * 1000
        : undefined,
      scope: response.scope ?? previous?.scope,
      tokenType: response.token_type ?? previous?.tokenType,
    };
  }

  private getClientId(): string {
    const clientId = this.config.getClientId();
    if (!clientId) throw new Error("OAuth client ID is not configured");
    return clientId;
  }

  private isExpired(tokens: OAuthTokens, skewMs = 0): boolean {
    return Boolean(
      tokens.expiresAt && this.config.now() >= tokens.expiresAt - skewMs,
    );
  }

  private markConnected(): void {
    this.setState({
      status: "connected",
      isAuthenticated: true,
      expiresAt: this.tokens?.expiresAt,
      error: undefined,
    });
    this.scheduleTokenRefresh();
  }

  private fail(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    this.setState({ status: "error", isAuthenticated: false, error: message });
    this.config.events.failed(message);
  }

  private setState(partial: Partial<OAuthState>): void {
    this.state = { ...this.state, ...partial };
    const state = this.getState();
    for (const listener of this.listeners) {
      try {
        listener(state);
      } catch (error) {
        this.log("error", "OAuth state listener failed", error);
      }
    }
  }

  private scheduleTokenRefresh(): void {
    this.clearRefreshTimer();
    if (
      this.lifetime.signal.aborted ||
      !this.tokens?.expiresAt ||
      !this.tokens.refreshToken
    )
      return;

    const remaining = Math.max(0, this.tokens.expiresAt - this.config.now());
    const delay =
      remaining - Math.min(SCHEDULED_REFRESH_LEAD_MS, remaining / 2);
    // Timers beyond 2^31-1 ms fire immediately, which would refresh a
    // long-lived token in a tight loop. Wait in steps instead.
    if (delay > MAX_TIMER_DELAY_MS) {
      this.refreshTimer = this.config.timers.setTimeout(
        () => this.scheduleTokenRefresh(),
        MAX_TIMER_DELAY_MS,
      );
      return;
    }
    this.refreshTimer = this.config.timers.setTimeout(() => {
      void this.refreshAccessToken().catch((error) => {
        this.log("error", "Scheduled OAuth token refresh failed", error);
      });
    }, delay);
  }

  private clearRefreshTimer(): void {
    if (!this.refreshTimer) return;
    this.config.timers.clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
  }

  private cancelPendingAuthorization(): void {
    this.authorizationAttempt = null;
    const pending = this.pendingAuthorization;
    this.pendingAuthorization = null;
    pending?.session.close();
  }

  private log(
    level: "debug" | "info" | "warn" | "error",
    ...args: unknown[]
  ): void {
    this.config.logger[level](`[OAuth:${this.config.extensionId}]`, ...args);
  }
}

const oauthErrorBodySchema = z.object({
  error: z.string().optional(),
  error_description: z.string().optional(),
});

async function readOAuthError(response: Response): Promise<string> {
  const body = await response.text();
  if (!body) return response.statusText || "unknown error";
  try {
    const raw: unknown = JSON.parse(body);
    const parsed = oauthErrorBodySchema.safeParse(raw);
    if (!parsed.success) return "unknown error";
    return (
      parsed.data.error_description ?? parsed.data.error ?? "unknown error"
    );
  } catch {
    return "provider returned a non-JSON error";
  }
}
