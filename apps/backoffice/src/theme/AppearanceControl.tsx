import { useEffect, useState } from "react";

type Appearance = "system" | "light" | "dark";
const storageKey = "apollo.appearance";

function preference(): Appearance {
  try {
    const value = localStorage.getItem(storageKey);
    if (value === "light" || value === "dark") return value;
  } catch {
    // Appearance remains usable when browser storage is blocked.
  }
  return "system";
}

export function AppearanceControl() {
  const [appearance, setAppearance] = useState<Appearance>(preference);
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme =
        appearance === "system" ? (media?.matches ? "dark" : "light") : appearance;
    };
    apply();
    media?.addEventListener("change", apply);
    return () => media?.removeEventListener("change", apply);
  }, [appearance]);

  function change(value: string) {
    if (value !== "system" && value !== "light" && value !== "dark") return;
    setAppearance(value);
    try {
      localStorage.setItem(storageKey, value);
    } catch {
      // Persistence failure must not prevent changing the current interface.
    }
  }

  return (
    <label className="appearance-control">
      Tema
      <select
        className="input"
        aria-label="Tema de la interfaz"
        value={appearance}
        onChange={(event) => change(event.target.value)}
      >
        <option value="system">Sistema</option>
        <option value="light">Claro</option>
        <option value="dark">Oscuro</option>
      </select>
    </label>
  );
}
