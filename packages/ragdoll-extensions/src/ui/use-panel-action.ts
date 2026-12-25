import { useCallback, useRef, useState, type FocusEvent } from "react";

export interface PanelActionState {
  run: (action: (() => void | Promise<void>) | undefined) => Promise<void>;
  pending: boolean;
  error: string;
}

export interface PendingControlAttributes {
  "aria-busy"?: true;
  "aria-disabled"?: true;
}

export interface ControlStateAttributes extends PendingControlAttributes {
  disabled: boolean;
  onFocus: () => void;
  onBlur: (event: FocusEvent) => void;
}

/** Keeps a user action pending until it settles and exposes failures for retry. */
export function usePanelAction(): PanelActionState {
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const run = useCallback(
    async (action: (() => void | Promise<void>) | undefined) => {
      if (!action || inFlight.current) return;
      inFlight.current = true;
      setPending(true);
      setError("");
      try {
        await action();
      } catch (error) {
        setError(error instanceof Error ? error.message : String(error));
      } finally {
        inFlight.current = false;
        setPending(false);
      }
    },
    [],
  );
  return { run, pending, error };
}

/**
 * Marks a control whose action is still running. The native `disabled`
 * attribute would drop keyboard focus. `run` already ignores a second press.
 */
export function pendingControl(pending: boolean): PendingControlAttributes {
  return pending ? { "aria-busy": true, "aria-disabled": true } : {};
}

/**
 * For a control that can become unavailable because of its own action. It keeps
 * keyboard focus until the user moves on. The caller ignores presses meanwhile.
 */
export function useControlState(
  disabled: boolean,
  pending: boolean,
): ControlStateAttributes {
  const [focused, setFocused] = useState(false);
  return {
    disabled: disabled && !focused,
    ...(disabled ? { "aria-disabled": true } : {}),
    ...pendingControl(pending),
    onFocus: () => setFocused(true),
    // The control is still the active element when only the window lost focus.
    onBlur: (event: FocusEvent) =>
      setFocused(document.activeElement === event.currentTarget),
  };
}
