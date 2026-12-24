import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { JsonValue } from "@vokality/ragdoll-extensions";
import type {
  AppApproval,
  AppToolCall,
  ConversationApp,
} from "../../shared/conversation-app";
import type { ConversationViewItem } from "../../shared/conversation";
import type { ApprovalRequest, InputResponse } from "../../shared/tool-input";
import { useNearView } from "../hooks/use-near-view";
import { AppBridge } from "../application/app-bridge";
import type { ConversationAppClient } from "../application/conversation-app-client";
import { ApprovalCard } from "./approval-card";
import { Button } from "./ui/button";
import { Icon } from "./ui/icons";
import "./conversation-items.css";

const MIN_HEIGHT = 80;
const MAX_HEIGHT = 600;
/** Until the app reports its own size. */
const INITIAL_HEIGHT = 240;
const MAX_WAITING_APPROVALS = 5;

interface WaitingApproval {
  id: number;
  request: ApprovalRequest;
  decide(approval: AppApproval | null): void;
}

function toApproval(response: InputResponse): AppApproval | null {
  if (response.action !== "approve") return null;
  return response.remember ? "always" : "once";
}

/** Only a click or key press in the app or Lumen lets an app act on its own. */
function requireUserAction(): void {
  if (!navigator.userActivation.isActive)
    throw new Error("This needs a click from the user");
}

interface AppProps {
  apps: ConversationAppClient;
  onDraft: (text: string) => boolean;
}

interface ConversationAppViewProps extends AppProps {
  view: ConversationViewItem;
}

/**
 * An app from a connection, placed in the conversation by one of its tools.
 * Each app contacts its server and runs in its own page, so one further up in
 * the conversation waits until the user scrolls to it.
 */
export function ConversationAppView(props: ConversationAppViewProps) {
  const { ref, isNear } = useNearView<HTMLDivElement>();
  if (isNear) return <OpenedApp {...props} />;
  return (
    <div ref={ref} className="conversation-panel">
      <p className="conversation-note">{props.view.label}</p>
    </div>
  );
}

function OpenedApp({
  view: { id, label },
  apps,
  onDraft,
}: ConversationAppViewProps) {
  const subscribe = useCallback(
    (listener: () => void) => apps.subscribe(id, listener),
    [apps, id],
  );
  const state = useSyncExternalStore(subscribe, () => apps.getSnapshot(id));
  const [retrying, setRetrying] = useState(false);
  const [retried, setRetried] = useState(false);
  if (state.status === "ready")
    return (
      <RunningApp
        id={id}
        label={label}
        app={state.app}
        takeFocus={retried}
        apps={apps}
        onDraft={onDraft}
      />
    );
  return (
    <div className="conversation-panel">
      {state.status === "waiting" ? (
        <p className="conversation-note">Loading {label}…</p>
      ) : (
        <div className="conversation-note app-unavailable">
          <p>
            {label} can’t be shown. {state.reason}
          </p>
          {state.canRetry && (
            <Button
              loading={retrying}
              loadingLabel="Trying again…"
              onClick={() => {
                setRetrying(true);
                setRetried(true);
                void apps.retry(id).finally(() => setRetrying(false));
              }}
            >
              Try again
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function RunningApp({
  id,
  label,
  app,
  takeFocus,
  apps,
  onDraft,
}: AppProps & {
  id: string;
  label: string;
  app: ConversationApp;
  /** The button that opened the app is gone, so the app gets its focus. */
  takeFocus: boolean;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(INITIAL_HEIGHT);
  const [approvals, setApprovals] = useState<WaitingApproval[]>([]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const { origin } = app;
    const waiting = new Map<number, WaitingApproval>();
    let nextId = 0;
    const showWaiting = () => setApprovals([...waiting.values()]);
    const ask = (request: ApprovalRequest) =>
      new Promise<AppApproval | null>((resolve, reject) => {
        if (waiting.size >= MAX_WAITING_APPROVALS) {
          reject(new Error("Too many actions are waiting for the user"));
          return;
        }
        const approvalId = nextId++;
        waiting.set(approvalId, {
          id: approvalId,
          request,
          decide(approval) {
            waiting.delete(approvalId);
            showWaiting();
            resolve(approval);
          },
        });
        showWaiting();
      });
    const callTool = async (call: AppToolCall): Promise<JsonValue> => {
      let outcome = await apps.callTool(id, call);
      if (outcome.status === "approval-required") {
        const approval = await ask(outcome.request);
        if (!approval) throw new Error("The user did not allow this action");
        outcome = await apps.callTool(id, call, approval);
      }
      if (outcome.status === "completed") return outcome.result;
      throw new Error(
        outcome.status === "failed" ? outcome.error : "Approval is required",
      );
    };
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
    const bridge = new AppBridge(
      app,
      {
        locale: navigator.language,
        timeZone,
        width: frame.clientWidth,
        maxHeight: MAX_HEIGHT,
      },
      {
        send: (message) => frame.contentWindow?.postMessage(message, origin),
        resize: (next) =>
          setHeight(
            Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(next))),
          ),
        callTool,
        readResource: (uri) => apps.readResource(id, uri),
        openLink: async (url) => {
          requireUserAction();
          await apps.openLink(url);
        },
        draft: (text) => {
          requireUserAction();
          if (!onDraft(text))
            throw new Error("The user is already writing a message");
        },
        updateContext: (context) => apps.updateContext(id, context),
      },
    );
    const receive = (event: MessageEvent<unknown>) => {
      if (event.source === frame.contentWindow && event.origin === origin)
        void bridge.receive(event.data);
    };
    window.addEventListener("message", receive);
    return () => {
      window.removeEventListener("message", receive);
      bridge.close("The conversation no longer shows this app");
      for (const approval of [...waiting.values()]) approval.decide(null);
    };
  }, [app, apps, id, onDraft]);

  useEffect(() => {
    if (takeFocus && document.activeElement === document.body)
      frameRef.current?.focus();
  }, [takeFocus]);

  const [approval] = approvals;
  return (
    <>
      <section
        className="conversation-app"
        data-plain={!app.prefersBorder || undefined}
        // An app can change many times a minute. Announcing that would talk
        // over the conversation.
        aria-live="off"
      >
        <p>
          <Icon name="integrations" size={14} />
          <span>
            {label} <small>from {app.connectionName}</small>
          </span>
        </p>
        <iframe
          ref={frameRef}
          src={`${app.origin}/`}
          title={`${label}, from ${app.connectionName}`}
          sandbox="allow-scripts allow-same-origin allow-forms"
          style={{ height }}
        />
      </section>
      {approval && (
        <ApprovalCard
          key={approval.id}
          request={approval.request}
          respond={async (response) => {
            approval.decide(toApproval(response));
            frameRef.current?.focus();
          }}
        />
      )}
    </>
  );
}
