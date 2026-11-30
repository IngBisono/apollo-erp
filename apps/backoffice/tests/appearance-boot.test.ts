import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";

const source = readFileSync(new URL("../public/appearance-boot.js", import.meta.url), "utf8");
for (const saved of ["light", "dark", "system", "invalid", null]) {
  for (const systemDark of [false, true]) {
    it(`boot resolves ${saved} with systemDark=${systemDark} without React`, () => {
      const document = { documentElement: { dataset: { theme: "" } } };
      runInNewContext(source, {
        document,
        localStorage: { getItem: () => saved },
        window: { matchMedia: () => ({ matches: systemDark }) },
      });
      expect(document.documentElement.dataset.theme).toBe(
        saved === "light" || saved === "dark" ? saved : systemDark ? "dark" : "light",
      );
    });
  }
}
it("boot remains usable without storage or matchMedia", () => {
  const document = { documentElement: { dataset: { theme: "" } } };
  runInNewContext(source, {
    document,
    localStorage: {
      getItem: () => {
        throw new Error("denied");
      },
    },
    window: {},
  });
  expect(document.documentElement.dataset.theme).toBe("light");
});
