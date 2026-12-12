import { useEffect, useState } from "react";
import { Sky, Wordmark } from "./sky";

export function LoadingScreen() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 150);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="welcome" role="status" aria-label="Loading Lumen">
      {visible && (
        <>
          <Sky />
          <Wordmark />
          <p className="enter-2">Waking up…</p>
        </>
      )}
    </div>
  );
}
