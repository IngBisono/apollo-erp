import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { type ReactNode, type RefObject, useEffect, useRef } from "react";

/**
 * When pending disables the focused control inside an open dialog, move focus to the scrollable
 * dialog surface without scrolling so Radix FocusScope keeps Tab trapped inside the modal.
 */
export function usePendingDialogFocus(
  open: boolean,
  pending: boolean,
  contentRef: RefObject<HTMLDivElement | null>,
) {
  useEffect(() => {
    if (!open || !pending) return;
    const content = contentRef.current;
    if (!content) return;
    const active = document.activeElement;
    const activeLostToDisabled =
      !active ||
      active === document.body ||
      (active instanceof Element &&
        (active.matches(":disabled") || Boolean(active.closest("fieldset[disabled]"))));
    if (activeLostToDisabled) {
      content.focus({ preventScroll: true });
    }
  }, [open, pending, contentRef]);
}

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  pending?: boolean;
  wide?: boolean;
  /** Dialogs that only show information are not alerts. */
  role?: "alertdialog" | "dialog";
  /** Without a trigger or cancel primitive Radix leaves focus where it was: place it here. */
  onOpenAutoFocus?: (event: Event) => void;
  onCloseAutoFocus?: (event: Event) => void;
  children: ReactNode;
};

/**
 * Isolated modal form dialog built on Radix AlertDialog primitives so underlying primitives
 * can be swapped in one place without touching feature views.
 */
export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  pending = false,
  wide = false,
  role = "alertdialog",
  onOpenAutoFocus,
  onCloseAutoFocus,
  children,
}: Props) {
  const contentRef = useRef<HTMLDivElement>(null);
  usePendingDialogFocus(open, pending, contentRef);

  return (
    <AlertDialog.Root open={open} onOpenChange={pending ? undefined : onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="dialog-overlay" />
        <AlertDialog.Content
          ref={contentRef}
          role={role}
          tabIndex={0}
          className={wide ? "dialog-content dialog-content-wide" : "dialog-content"}
          onOpenAutoFocus={onOpenAutoFocus}
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <AlertDialog.Title className="dialog-title">{title}</AlertDialog.Title>
          {description ? (
            <AlertDialog.Description className="dialog-description">
              {description}
            </AlertDialog.Description>
          ) : null}
          {children}
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
