import * as AlertDialog from "@radix-ui/react-alert-dialog";
import type { ReactNode } from "react";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  pending?: boolean;
  wide?: boolean;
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
  children,
}: Props) {
  return (
    <AlertDialog.Root open={open} onOpenChange={pending ? undefined : onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="dialog-overlay" />
        <AlertDialog.Content
          className={wide ? "dialog-content dialog-content-wide" : "dialog-content"}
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
