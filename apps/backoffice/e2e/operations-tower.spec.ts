import { expect, type Page, test } from "@playwright/test";
import type { OperationTransferService } from "../src/api/operations-api";
import { inspect, start } from "./operations-harness";
import { createUnplannedBackend, goShowService, reservationService } from "./unplanned-fixture";

const uuid = (prefix: string, n: number) =>
  `${prefix}-1111-4111-8111-${String(n).padStart(12, "0")}`;
const NAMES = [
  "Mateo Santana",
  "Lucía Domínguez de la Concepción",
  "Elena Vargas",
  "Oliver Brandt",
  "Amélie Fournier",
];

/** 58 services around 14:15: past ones, the next two hours, the evening and four unplanned. */
function busyDay() {
  const booked = Array.from({ length: 54 }, (_, n) => {
    const minutes = 7 * 60 + n * 16;
    const settled = minutes < 14 * 60 && n % 9 !== 4;
    const assigned = settled || n % 4 !== 1;
    const attention: OperationTransferService["attention"][number][] = [];
    if (!assigned) attention.push("unassigned");
    if (!settled && n % 11 === 7) attention.push("route_changed");
    if (!settled && assigned && n % 13 === 6) attention.push("resource_conflict");
    if (!settled && minutes < 14 * 60 + 15) attention.push("overdue");
    else if (!settled && minutes <= 15 * 60 + 15) attention.push("next_60");
    else if (!settled && minutes <= 16 * 60 + 15) attention.push("next_120");
    return reservationService({
      id: uuid("aaaa0001", n),
      mission_id: uuid("bbbb0001", n),
      route_id: uuid("dddd0001", n),
      code: `R-${String(1001 + n)}`,
      holder_name: NAMES[n % NAMES.length],
      lead_name: NAMES[n % NAMES.length],
      scheduled_at: `2026-12-20T${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:00-04:00`,
      planning_status: assigned ? "assigned" : "unassigned",
      execution_status: settled ? (n % 10 === 2 ? "no_show" : "completed") : "pending",
      route_changed: attention.includes("route_changed"),
      assignment: assigned
        ? {
            kind: "own",
            driver_id: uuid("eeee0001", n % 6),
            vehicle_id: uuid("eeee0002", n % 6),
            driver_name: `Chofer Sintético ${(n % 6) + 1}`,
            vehicle_label: `Van 0${(n % 6) + 1}`,
          }
        : null,
      attention,
    });
  });
  const extra = [0, 1, 2, 3].map((n) =>
    goShowService({
      id: uuid("aaaa0002", n),
      mission_id: uuid("bbbb0002", n),
      origin: n % 2 ? "agency_urgent" : "go_show",
      scheduled_at: `2026-12-20T1${4 + n}:05:00-04:00`,
      attention: ["unassigned", "unregularized", ...(n === 0 ? (["overdue"] as const) : [])],
    }),
  );
  return [...booked, ...extra];
}

const figures = (page: Page) => page.getByRole("region", { name: "Indicadores del día" });
const rows = (page: Page) => page.locator(".operations-board-table tbody tr");

test("the figure of every indicator is the number of rows it shows, by keyboard and from the URL", async ({
  page,
}) => {
  const errors = await start(
    page,
    createUnplannedBackend({ services: busyDay() }),
    "/app/operaciones",
  );
  await expect(rows(page)).toHaveCount(50);
  await inspect(page, "dia-cargado");

  const buttons = figures(page).getByRole("listitem").getByRole("button");
  await expect(buttons).toHaveCount(9);
  for (let index = 0; index < 9; index += 1) {
    const button = buttons.nth(index);
    const figure = Number(await button.locator("strong").innerText());
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(rows(page)).toHaveCount(figure);
    await expect(button.locator("strong")).toHaveText(String(figure));
    await expect(button).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(rows(page)).toHaveCount(50);
  }

  await figures(page)
    .getByRole("button", { name: /^Atrasado/ })
    .click();
  await expect(page).toHaveURL(/indicator=overdue/);
  await inspect(page, "indicador-atrasado");
  await page.reload();
  await expect(figures(page).getByRole("button", { name: /^Atrasado/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("button", { name: "Limpiar filtros" }).click();
  await expect(page).not.toHaveURL(/indicator/);
  expect(errors).toEqual([]);
});

test("priority order across pages, and withdrawn services leave it behind", async ({ page }) => {
  const errors = await start(
    page,
    createUnplannedBackend({ services: busyDay() }),
    "/app/operaciones",
  );
  await figures(page).getByRole("button", { name: "Por prioridad" }).click();
  await expect(page).toHaveURL(/sort=priority/);
  await expect(rows(page).first().getByText("Atrasado")).toBeVisible();
  await inspect(page, "orden-prioridad");
  await page.getByRole("button", { name: "Siguiente" }).last().click();
  await expect(rows(page)).toHaveCount(8);
  await expect(
    rows(page)
      .last()
      .getByText(/Completado|No-show/),
  ).toBeVisible();

  await page.getByRole("button", { name: "Ver retirados" }).click();
  await expect(page).toHaveURL(/closed=true/);
  await expect(page).not.toHaveURL(/sort|indicator/);
  await expect(figures(page)).toHaveCount(0);
  await page.goto("/app/operaciones?closed=true&indicator=overdue&sort=priority");
  await expect(page.getByText("Sin servicios retirados en esta fecha")).toBeVisible();
  await expect(page).not.toHaveURL(/sort|indicator/);
  expect(errors).toEqual([]);
});

test("who performs it travels as an identifier, and a day without them says so", async ({
  page,
}) => {
  const errors = await start(
    page,
    createUnplannedBackend({ services: busyDay() }),
    "/app/operaciones",
  );
  const select = page.getByLabel("Quién lo presta");
  await select.selectOption({ label: "Chofer Sintético 3" });
  await expect(page).toHaveURL(/assignee=driver-eeee0001-1111-4111-8111-000000000002/);
  expect(decodeURIComponent(page.url())).not.toMatch(/Chofer|Sint/);
  await expect(rows(page).first()).toContainText("Chofer Sintético 3");
  await page.getByRole("button", { name: "Siguiente" }).first().click();
  await expect(
    page.getByText("Quien elegiste ya no tiene servicios asignados este día."),
  ).toBeVisible();
  await expect(select).toHaveValue(/^driver-/);
  await inspect(page, "dia-vacio-con-filtro");
  await page.getByRole("button", { name: "Quitar este filtro" }).click();
  await expect(select).toBeFocused();
  await expect(page).not.toHaveURL(/assignee/);
  await inspect(page, "dia-vacio");
  expect(errors).toEqual([]);
});

test("the automatic update keeps focus and filters, and speaks only when a figure changes", async ({
  page,
}) => {
  const backend = createUnplannedBackend({ services: busyDay() });
  const errors = await start(page, backend, "/app/operaciones?sort=priority");
  const overdue = figures(page).getByRole("button", { name: /^Atrasado/ });
  await expect(rows(page)).toHaveCount(50);
  const before = Number(await overdue.locator("strong").innerText());
  const announcement = figures(page).getByRole("status");
  const refresh = page.getByRole("button", { name: "Actualizar" });
  const updates = () =>
    backend.requests.filter(({ path }) => path === "/operations/services").length;

  await refresh.focus();
  const first = updates();
  await page.clock.runFor(61_000);
  await expect.poll(updates).toBeGreaterThan(first);
  await expect(announcement).toHaveText("");
  await expect(refresh).toBeFocused();

  const late = [...backend.services.values()].find((service) =>
    service.attention.includes("next_60"),
  );
  if (!late) throw new Error("The synthetic day has a service within the hour.");
  backend.services.set(late.id, {
    ...late,
    attention: [...late.attention.filter((flag) => flag !== "next_60"), "overdue"],
  } as typeof late);
  await page.clock.runFor(61_000);
  await expect(overdue.locator("strong")).toHaveText(String(before + 1));
  await expect(announcement).toContainText(`Atrasado ${before + 1}`);
  await expect(refresh).toBeFocused();
  await expect(page).toHaveURL(/sort=priority/);
  expect(errors).toEqual([]);
});
