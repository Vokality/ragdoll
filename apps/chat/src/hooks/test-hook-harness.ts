import React, { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

class MinimalNode {
  readonly nodeType: number;
  readonly nodeName: string;
  readonly tagName: string;
  readonly ownerDocument: MinimalDocument;
  readonly childNodes: MinimalNode[] = [];
  readonly style: Record<string, string> = {};
  parentNode: MinimalNode | null = null;
  nodeValue: string | null = null;

  constructor(
    nodeType: number,
    nodeName: string,
    ownerDocument: MinimalDocument,
  ) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.tagName = nodeName;
    this.ownerDocument = ownerDocument;
  }

  get firstChild(): MinimalNode | null {
    return this.childNodes[0] ?? null;
  }

  appendChild(child: MinimalNode): MinimalNode {
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  removeChild(child: MinimalNode): MinimalNode {
    const index = this.childNodes.indexOf(child);
    if (index >= 0) this.childNodes.splice(index, 1);
    child.parentNode = null;
    return child;
  }

  insertBefore(child: MinimalNode, ref: MinimalNode | null): MinimalNode {
    child.parentNode = this;
    const index = ref ? this.childNodes.indexOf(ref) : -1;
    if (index >= 0) this.childNodes.splice(index, 0, child);
    else this.childNodes.push(child);
    return child;
  }

  addEventListener(): void {}
  removeEventListener(): void {}
  setAttribute(): void {}
  removeAttribute(): void {}
}

class MinimalIFrameElement extends MinimalNode {}

class MinimalDocument {
  readonly nodeType = 9;
  readonly nodeName = "#document";
  readonly defaultView = globalThis;
  readonly activeElement: MinimalNode | null = null;
  readonly documentElement: MinimalNode;
  readonly body: MinimalNode;

  constructor() {
    this.documentElement = this.createElement("html");
    this.body = this.createElement("body");
  }

  createElement(tag: string): MinimalNode {
    return new MinimalNode(1, tag.toUpperCase(), this);
  }

  createTextNode(text: string): MinimalNode {
    const node = new MinimalNode(3, "#text", this);
    node.nodeValue = text;
    return node;
  }

  createComment(text: string): MinimalNode {
    const node = new MinimalNode(8, "#comment", this);
    node.nodeValue = text;
    return node;
  }

  addEventListener(): void {}
  removeEventListener(): void {}
}

function installMinimalDom(): { doc: MinimalDocument; restore: () => void } {
  const doc = new MinimalDocument();
  const globals = globalThis as unknown as Record<string, unknown>;
  const keys = [
    "IS_REACT_ACT_ENVIRONMENT",
    "window",
    "document",
    "Element",
    "HTMLElement",
    "HTMLIFrameElement",
  ] as const;
  const previous = new Map<string, { existed: boolean; value: unknown }>();
  for (const key of keys) {
    previous.set(key, { existed: key in globals, value: globals[key] });
  }
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  globals.window = globalThis;
  globals.document = doc;
  globals.Element = MinimalNode;
  globals.HTMLElement = MinimalNode;
  globals.HTMLIFrameElement = MinimalIFrameElement;
  return {
    doc,
    restore() {
      for (const [key, entry] of previous) {
        if (entry.existed) globals[key] = entry.value;
        else delete globals[key];
      }
    },
  };
}

export interface RenderedHook<T> {
  current(): T;
  rerender(): Promise<void>;
  unmount(): Promise<void>;
}

/**
 * Mounts a React hook inside `react-dom/client` with a minimal DOM stub so
 * hook tests execute in milliseconds under `bun test`.
 */
export async function renderHook<T>(
  useHook: () => T,
  renderChild?: (value: T) => ReactElement | null,
): Promise<RenderedHook<T>> {
  const { doc, restore } = installMinimalDom();
  const container = doc.createElement("div");
  const root: Root = createRoot(container as unknown as Element);
  let latest!: T;

  function Harness() {
    latest = useHook();
    return renderChild ? renderChild(latest) : null;
  }

  const mount = async () => {
    await act(async () => {
      root.render(React.createElement(Harness));
    });
  };
  await mount();

  return {
    current: () => latest,
    rerender: mount,
    unmount: async () => {
      try {
        await act(async () => {
          root.unmount();
        });
      } finally {
        restore();
      }
    },
  };
}
