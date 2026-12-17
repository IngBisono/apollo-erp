import { CircleAlert, Inbox } from "lucide-react";
import { Button } from "./Button";
import { Spinner } from "./Spinner";

type Props = {
  kind: "loading" | "empty" | "error";
  title: string;
  description?: string;
  onRetry?: () => void;
  secondaryAction?: { label: string; onClick: () => void };
};

export function StatePanel({ kind, title, description, onRetry, secondaryAction }: Props) {
  const Icon = kind === "error" ? CircleAlert : Inbox;
  return (
    <div className="state-panel">
      <div
        className={kind === "error" ? "state-message error" : "state-message"}
        role={kind === "error" ? "alert" : "status"}
      >
        {kind === "loading" ? <Spinner decorative /> : <Icon aria-hidden="true" />}
        <div>
          <p className="state-title">{title}</p>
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
