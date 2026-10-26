import { CircleAlert, Inbox, LoaderCircle } from "lucide-react";
import { Button } from "./Button";

type Props = {
  kind: "loading" | "empty" | "error";
  title: string;
  description?: string;
  onRetry?: () => void;
};

export function StatePanel({ kind, title, description, onRetry }: Props) {
  const Icon = kind === "error" ? CircleAlert : kind === "loading" ? LoaderCircle : Inbox;
  return (
    <div className="state-panel">
      <div
        className={kind === "error" ? "state-message error" : "state-message"}
        role={kind === "error" ? "alert" : "status"}
      >
        <Icon aria-hidden="true" />
        <div>
          <p className="state-title">{title}</p>
          {description && <p className="muted">{description}</p>}
        </div>
      </div>
      {kind === "error" && onRetry && <Button onClick={onRetry}>Reintentar</Button>}
    </div>
  );
}
