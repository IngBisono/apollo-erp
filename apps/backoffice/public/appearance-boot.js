// A classic, same-origin head script applies appearance before styles can paint.
(() => {
  let preference = "system";
  try {
    const saved = localStorage.getItem("apollo.appearance");
    if (saved === "light" || saved === "dark") preference = saved;
  } catch {
    // Browser storage is optional; never block access for a cosmetic preference.
  }
  document.documentElement.dataset.theme =
    preference === "system"
      ? window.matchMedia?.("(prefers-color-scheme: dark)")?.matches
        ? "dark"
        : "light"
      : preference;
})();
