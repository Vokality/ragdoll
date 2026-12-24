import { Component, type ReactNode } from "react";

interface RenderBoundaryProps {
  /** Shown in place of children that failed to render. */
  fallback: ReactNode;
  /** A new value renders the children again after a failure. */
  resetOn?: unknown;
  children: ReactNode;
}

interface RenderBoundaryState {
  failed: boolean;
  resetOn: unknown;
}

/** Keeps a render failure inside one part of the screen. */
export class RenderBoundary extends Component<
  RenderBoundaryProps,
  RenderBoundaryState
> {
  override state: RenderBoundaryState = {
    failed: false,
    resetOn: this.props.resetOn,
  };

  static getDerivedStateFromError(): Partial<RenderBoundaryState> {
    return { failed: true };
  }

  static getDerivedStateFromProps(
    { resetOn }: RenderBoundaryProps,
    state: RenderBoundaryState,
  ): RenderBoundaryState | null {
    return Object.is(resetOn, state.resetOn)
      ? null
      : { failed: false, resetOn };
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
