// Adapted from shadcn/ui (MIT), selected through 21st. See docs/licensing/21st-spinner.md.
import { LoaderCircle } from "lucide-react";
import type { ComponentProps } from "react";

type Props = ComponentProps<"svg"> & { decorative?: boolean };

export function Spinner({
  decorative = false,
  className = "",
  role = "status",
  "aria-label": label = "Cargando",
  "aria-hidden": hidden,
  ...props
}: Props) {
  return (
    <LoaderCircle
      {...props}
      data-slot="spinner"
      role={decorative ? undefined : role}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative || hidden}
      className={`spinner ${className}`.trim()}
    />
  );
}
