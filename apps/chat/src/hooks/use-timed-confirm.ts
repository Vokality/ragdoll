import { useCallback, useEffect, useRef, useState } from "react";

const CONFIRM_WINDOW_MS = 4000;

/**
 * Two-step confirmation for a destructive button. It disarms after a few
 * seconds, so the button never stays armed indefinitely.
 */
export function useTimedConfirm() {
  const [isArmed, setIsArmed] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const disarm = useCallback(() => {
    clearTimer();
    setIsArmed(false);
  }, [clearTimer]);

  /**
   * Handles a click on the button. True when the click confirms the action.
   * The second half of a double-click never does: nobody has read the warning.
   */
  const press = useCallback(
    ({ detail }: { detail: number }): boolean => {
      if (!isArmed) {
        clearTimer();
        setIsArmed(true);
        timerRef.current = setTimeout(
          () => setIsArmed(false),
          CONFIRM_WINDOW_MS,
        );
        return false;
      }
      if (detail > 1) return false;
      disarm();
      return true;
    },
    [clearTimer, disarm, isArmed],
  );

  useEffect(() => clearTimer, [clearTimer]);

  return { isArmed, press, disarm };
}
