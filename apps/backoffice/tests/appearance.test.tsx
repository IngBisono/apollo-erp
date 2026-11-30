// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { AppearanceControl } from "../src/theme/AppearanceControl";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});

it("persists an explicit choice and restores it on remount", async () => {
  const view = render(<AppearanceControl />);
  await userEvent.selectOptions(screen.getByRole("combobox"), "dark");
  expect(document.documentElement.dataset.theme).toBe("dark");
  expect(localStorage.getItem("apollo.appearance")).toBe("dark");
  view.unmount();
  render(<AppearanceControl />);
  expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("dark");
  expect(document.documentElement.dataset.theme).toBe("dark");
});

it("follows system changes only in system mode and removes its listener", async () => {
  const media = new EventTarget() as MediaQueryList;
  Object.defineProperty(media, "matches", { value: true, writable: true });
  const remove = vi.spyOn(media, "removeEventListener");
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => media),
  );
  const view = render(<AppearanceControl />);
  expect(document.documentElement.dataset.theme).toBe("dark");
  act(() => {
    Object.assign(media, { matches: false });
    media.dispatchEvent(new Event("change"));
  });
  expect(document.documentElement.dataset.theme).toBe("light");
  await userEvent.selectOptions(screen.getByRole("combobox"), "dark");
  act(() => media.dispatchEvent(new Event("change")));
  expect(document.documentElement.dataset.theme).toBe("dark");
  await userEvent.selectOptions(screen.getByRole("combobox"), "system");
  expect(document.documentElement.dataset.theme).toBe("light");
  view.unmount();
  expect(remove).toHaveBeenCalled();
});

it("ignores an invalid stored preference without affecting other storage", () => {
  localStorage.setItem("apollo.appearance", "unknown");
  localStorage.setItem("synthetic-other", "preserve");
  render(<AppearanceControl />);
  expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("system");
  expect(document.documentElement.dataset.theme).toBe("light");
  expect(localStorage.getItem("synthetic-other")).toBe("preserve");
});

it("still switches themes when reading and writing storage are denied", async () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("denied");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("denied");
  });
  render(<AppearanceControl />);
  await userEvent.selectOptions(screen.getByRole("combobox"), "dark");
  expect(document.documentElement.dataset.theme).toBe("dark");
});
