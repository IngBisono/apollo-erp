import type { ComponentProps } from "react";
import { Spinner } from "./Spinner";

type Props = ComponentProps<"button"> & {
  variant?: "default" | "primary";
  pending?: boolean;
  pendingLabel?: string;
};

export function Button({
  variant = "default",
  pending = false,
  pendingLabel,
  type = "button",
  disabled,
  className = "",
  "aria-busy": busy,
  children,
  ...props
}: Props) {
  return (
    <button
      {...props}
      type={type}
      className={`${variant === "primary" ? "primary" : ""} ${className}`.trim()}
      disabled={disabled || pending}
      aria-busy={pending || busy}
    >
      {pending && <Spinner decorative />}
      {pending && pendingLabel ? pendingLabel : children}
    </button>
  );
}
