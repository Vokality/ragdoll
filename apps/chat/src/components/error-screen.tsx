import { Button } from "./ui/button";
import { Icon } from "./ui/icons";
import { Sky, Wordmark } from "./sky";

/** Fills the window when Lumen cannot show anything else. */
export function ErrorScreen({
  title,
  message,
  actionLabel,
  onAction,
}: {
  title: string;
  message: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <main className="welcome application-error" role="alert">
      <Sky />
      <Wordmark />
      <h1>{title}</h1>
      <p>{message}</p>
      <Button variant="primary" onClick={onAction}>
        <Icon name="retry" />
        {actionLabel}
      </Button>
    </main>
  );
}
