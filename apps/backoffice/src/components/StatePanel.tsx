import { CircleAlert, Inbox } from "lucide-react";
import { Button } from "./Button";
import { Spinner } from "./Spinner";

type Props = {
  kind: "loading" | "empty" | "error";
  title: string;
  description?: string;
  /** The panel is the whole page, so its title is the heading of the page. */
  pageTitle?: boolean;
  onRetry?: () => void;
  secondaryAction?: { label: string; onClick: () => void };
};

export function StatePanel({
  kind,
  title,
  description,
  pageTitle,
  onRetry,
  secondaryAction,
}: Props) {
  const Title = pageTitle ? "h1" : "p";
  const Icon = kind === "error" ? CircleAlert : Inbox;
  return (
    <div className="state-panel">
      <div
        className={kind === "error" ? "state-message error" : "state-message"}
        role={kind === "error" ? "alert" : "status"}
      >
        {kind === "loading" ? <Spinner decorative /> : <Icon aria-hidden="true" />}
        <div>
          <Title className="state-title">{title}</Title>
          {description && <p className="muted">{description}</p>}
        </div>
      </div>
      {kind === "error" && (onRetry || secondaryAction) && (
        <div className="actions">
          {onRetry && <Button onClick={onRetry}>Reintentar</Button>}
          {secondaryAction && (
            <Button onClick={secondaryAction.onClick}>{secondaryAction.label}</Button>
          )}
        </div>
      )}
    </div>
  );
}
