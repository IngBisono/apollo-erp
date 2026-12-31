import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { type ReactNode, useRef } from "react";
import { es } from "../i18n/es";
import { usePendingDialogFocus } from "./FormDialog";
import { Spinner } from "./Spinner";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "default" | "danger";
  pending?: boolean;
  pendingLabel?: string;
  onConfirm: () => void | Promise<void>;
  trigger?: ReactNode;
};

/**
 * Isolated confirmation dialog built on Radix AlertDialog primitives.
 * All callers depend only on this wrapper so the underlying primitive can be swapped without touching screens.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = es.patterns.dialog.defaultConfirm,
  cancelLabel = es.patterns.dialog.defaultCancel,
  tone = "default",
  pending = false,
  pendingLabel = es.patterns.dialog.defaultPending,
  onConfirm,
  trigger,
}: Props) {
  const contentRef = useRef<HTMLDivElement>(null);
  usePendingDialogFocus(open, pending, contentRef);

  return (
    <AlertDialog.Root open={open} onOpenChange={pending ? undefined : onOpenChange}>
      {trigger && <AlertDialog.Trigger asChild>{trigger}</AlertDialog.Trigger>}
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="dialog-overlay" />
        <AlertDialog.Content ref={contentRef} tabIndex={0} className="dialog-content">
          <AlertDialog.Title className="dialog-title">{title}</AlertDialog.Title>
          <AlertDialog.Description className="dialog-description">
            {description}
          </AlertDialog.Description>
          <div className="actions dialog-actions">
            <AlertDialog.Cancel asChild>
              <button type="button" disabled={pending}>
                {cancelLabel}
              </button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <button
                type="button"
                className={tone === "danger" ? "danger" : "primary"}
                disabled={pending}
                aria-busy={pending}
                onClick={(event) => {
                  event.preventDefault();
                  if (!pending) {
                    void onConfirm();
                  }
                }}
              >
                {pending && <Spinner decorative />}
                {pending ? pendingLabel : confirmLabel}
              </button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
