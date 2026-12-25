import { z } from "zod";

const releaseSchema = z.object({
  tag_name: z.string().min(1),
  assets: z.array(
    z.object({
      name: z.string().min(1),
      browser_download_url: z.url(),
      // GitHub reports null for assets uploaded before it computed digests.
      digest: z.string().min(1).nullish(),
    }),
  ),
});

export interface ExtensionRelease {
  repoUrl: string;
  tag: string;
  downloadUrl: string;
  sha256?: string;
}

function parseSha256Digest(
  digest: string | null | undefined,
): string | undefined {
  if (!digest) return undefined;
  const match = /^sha256:([a-fA-F0-9]{64})$/.exec(digest);
  const hash = match?.[1];
  if (!hash) {
    throw new Error(`Unsupported GitHub asset digest '${digest}'`);
  }
  return hash.toLowerCase();
}

interface GitHubRepository {
  owner: string;
  repo: string;
  tag?: string;
}

export class GitHubReleaseService {
  private readonly request: (
    input: string,
    init?: RequestInit,
  ) => Promise<Response>;

  constructor(
    request: (input: string, init?: RequestInit) => Promise<Response>,
  ) {
    this.request = request;
  }

  async resolve(sourceUrl: string): Promise<ExtensionRelease> {
    const direct = this.parseDirectDownloadUrl(sourceUrl);
    if (direct) return direct;

    const repository = this.parseRepositoryUrl(sourceUrl);
    const endpoint = repository.tag
      ? `https://api.github.com/repos/${repository.owner}/${repository.repo}/releases/tags/${repository.tag}`
      : `https://api.github.com/repos/${repository.owner}/${repository.repo}/releases/latest`;
    const response = await this.request(endpoint, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "Lumen-Extension-Installer",
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 404)
      throw new Error(
        "No public release was found there. Check the address, and that the repository has a published release.",
      );
    if (!response.ok) {
      throw new Error(
        "GitHub couldn’t look up that release. Try again in a few minutes.",
      );
    }
    const release = releaseSchema.parse(await response.json());
    const asset = release.assets.find(
      ({ name }) =>
        name.toLowerCase().includes("ragdoll") &&
        name.toLowerCase().endsWith(".tar.gz"),
    );
    if (!asset)
      throw new Error("That release has no Lumen extension to install.");
    return {
      repoUrl: `https://github.com/${repository.owner}/${repository.repo}`,
      tag: release.tag_name,
      downloadUrl: asset.browser_download_url,
      sha256: parseSha256Digest(asset.digest),
    };
  }

  private parseRepositoryUrl(sourceUrl: string): GitHubRepository {
    const url = new URL(sourceUrl);
    if (url.protocol !== "https:" || url.hostname !== "github.com") {
      throw new Error("Enter an address that starts with https://github.com/.");
    }
    const segments = url.pathname.split("/").filter(Boolean);
    if (segments.length === 2) {
      return {
        owner: segments[0]!,
        repo: segments[1]!.replace(/\.git$/, ""),
      };
    }
    if (
      segments.length === 5 &&
      segments[2] === "releases" &&
      segments[3] === "tag"
    ) {
      return { owner: segments[0]!, repo: segments[1]!, tag: segments[4]! };
    }
    throw new Error(
      "Enter the address of a GitHub repository or one of its releases.",
    );
  }

  private parseDirectDownloadUrl(sourceUrl: string): ExtensionRelease | null {
    const url = new URL(sourceUrl);
    if (url.protocol !== "https:" || url.hostname !== "github.com") return null;
    const segments = url.pathname.split("/").filter(Boolean);
    if (
      segments.length !== 6 ||
      segments[2] !== "releases" ||
      segments[3] !== "download"
    ) {
      return null;
    }
    const filename = segments[5]!;
    if (
      !filename.toLowerCase().includes("ragdoll") ||
      !filename.endsWith(".tar.gz")
    ) {
      throw new Error(
        "That file isn’t a Lumen extension. Enter the address of its repository instead.",
      );
    }
    return {
      repoUrl: `https://github.com/${segments[0]}/${segments[1]}`,
      tag: segments[4]!,
      downloadUrl: url.toString(),
    };
  }
}
