// Adapted from Atomic CRM (MIT). See docs/audits/atomic-frontend.md and licenses/atomic-crm.txt.
import type { ComponentProps } from "react";

export function Input({ className = "", type, ...props }: ComponentProps<"input">) {
  return <input type={type} data-slot="input" className={`input ${className}`} {...props} />;
}
