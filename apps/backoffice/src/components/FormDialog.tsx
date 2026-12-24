import * as AlertDialog from "@radix-ui/react-alert-dialog";
import type { ReactNode } from "react";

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
  return (
    <AlertDialog.Root open={open} onOpenChange={pending ? undefined : onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="dialog-overlay" />
        <AlertDialog.Content
          role={role}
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
