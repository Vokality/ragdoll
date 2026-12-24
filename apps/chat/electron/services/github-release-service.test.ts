import { describe, expect, it, spyOn } from "bun:test";
import { GitHubReleaseService } from "./github-release-service.js";

function fakeFetch(
  body: unknown,
): (input: string, init?: RequestInit) => Promise<Response> {
  return async () => Response.json(body);
}

describe("GitHubReleaseService", () => {
  it.each([
    [404, "No public release was found there"],
    [403, "GitHub couldn’t look up that release"],
  ])("explains a %d from GitHub", async (status, explained) => {
    const service = new GitHubReleaseService(
      async () => new Response(null, { status }),
    );
    await expect(
      service.resolve("https://github.com/example/ext"),
    ).rejects.toThrow(explained);
  });

  it.each([
    ["https://example.com/ext", "starts with https://github.com/"],
    [
      "https://github.com/example",
      "a GitHub repository or one of its releases",
    ],
    [
      "https://github.com/example/ext/releases/download/v1/notes.zip",
      "isn’t a Lumen extension",
    ],
  ])("says what to enter instead of %s", async (address, explained) => {
    const service = new GitHubReleaseService(fakeFetch({}));
    await expect(service.resolve(address)).rejects.toThrow(explained);
  });

  it("gives GitHub a limited time to answer", async () => {
    const timeout = spyOn(AbortSignal, "timeout").mockReturnValue(
      AbortSignal.abort(new Error("Timed out")),
    );
    try {
      const service = new GitHubReleaseService(async (_input, init) => {
        init?.signal?.throwIfAborted();
        return Response.json({});
      });
      await expect(
        service.resolve("https://github.com/example/ext"),
      ).rejects.toThrow("Timed out");
    } finally {
      timeout.mockRestore();
    }
  });

  it("says when a release has nothing to install", async () => {
    const service = new GitHubReleaseService(
      fakeFetch({ tag_name: "v1.0.0", assets: [] }),
    );
    await expect(
      service.resolve("https://github.com/example/ext"),
    ).rejects.toThrow("no Lumen extension to install");
  });

  it("captures a sha256 GitHub asset digest", async () => {
    const service = new GitHubReleaseService(
      fakeFetch({
        tag_name: "v1.2.3",
        assets: [
          {
            name: "ragdoll-extension.tar.gz",
            browser_download_url:
              "https://github.com/example/ext/releases/download/v1.2.3/ragdoll-extension.tar.gz",
            digest:
              "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          },
        ],
      }),
    );

    await expect(
      service.resolve("https://github.com/example/ext"),
    ).resolves.toMatchObject({
      tag: "v1.2.3",
      sha256:
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    });
  });

  it("allows a release asset with no digest", async () => {
    const service = new GitHubReleaseService(
      fakeFetch({
        tag_name: "v1.2.3",
        assets: [
          {
            name: "ragdoll-extension.tar.gz",
            browser_download_url:
              "https://github.com/example/ext/releases/download/v1.2.3/ragdoll-extension.tar.gz",
          },
        ],
      }),
    );

    await expect(
      service.resolve("https://github.com/example/ext"),
    ).resolves.toMatchObject({
      tag: "v1.2.3",
      sha256: undefined,
    });
  });

  it("allows release assets whose digest GitHub reports as null", async () => {
    const service = new GitHubReleaseService(
      fakeFetch({
        tag_name: "v1.2.3",
        assets: [
          {
            name: "notes.txt",
            browser_download_url:
              "https://github.com/example/ext/releases/download/v1.2.3/notes.txt",
            digest: null,
          },
          {
            name: "ragdoll-extension.tar.gz",
            browser_download_url:
              "https://github.com/example/ext/releases/download/v1.2.3/ragdoll-extension.tar.gz",
            digest: null,
          },
        ],
      }),
    );

    await expect(
      service.resolve("https://github.com/example/ext"),
    ).resolves.toMatchObject({ tag: "v1.2.3", sha256: undefined });
  });

  it("rejects unsupported asset digests", async () => {
    const service = new GitHubReleaseService(
      fakeFetch({
        tag_name: "v1.2.3",
        assets: [
          {
            name: "ragdoll-extension.tar.gz",
            browser_download_url:
              "https://github.com/example/ext/releases/download/v1.2.3/ragdoll-extension.tar.gz",
            digest: "md5:not-sha256",
          },
        ],
      }),
    );

    await expect(
      service.resolve("https://github.com/example/ext"),
    ).rejects.toThrow("Unsupported GitHub asset digest");
  });
});
