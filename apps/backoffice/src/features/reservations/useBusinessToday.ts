import { useCallback, useEffect, useState } from "react";
import { msUntilNextSantoDomingoMidnight, todayInSantoDomingo } from "./santo-domingo-time";

/** Current business date, kept up to date across midnight and when the window regains focus. */
export function useBusinessToday(): readonly [today: string, refresh: () => string] {
  const [today, setToday] = useState(() => todayInSantoDomingo());
  const refresh = useCallback(() => {
    const next = todayInSantoDomingo();
    setToday(next);
    return next;
  }, []);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState !== "hidden") refresh();
    };
    const timer = window.setTimeout(refresh, msUntilNextSantoDomingoMidnight(today));
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [today, refresh]);

  return [today, refresh];
}
