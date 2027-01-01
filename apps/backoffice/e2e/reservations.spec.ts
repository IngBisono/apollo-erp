import { join } from "node:path";
import { inflateSync } from "node:zlib";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import {
  AGENCY_ID,
  AIRPORT_ID,
  adminMembership,
  calendarExcursion,
  calendarTransfer,
  EXCURSION_DATE,
  EXCURSION_ID,
  installExcursionReservationBackend,
  installMockReservationsBackend,
  LAST_LONG_VOUCHER_MEMBER,
  LODGING_ID,
  MULTI_ROUTE_ID,
  PERSON_RATE_ID,
  personExcursionRate,
  SHIFT_ID,
  SUPPLIERS,
  salesMembership,
  UNIT_RATE_ID,
  unitExcursionRate,
} from "./reservations-fixture";

test("creates and edits an excursion with accessible pickup overrides at desktop and 360 px", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const fixture = await installExcursionReservationBackend(page);
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  const snapshot = async (name: string) => {
    for (const width of [1440, 1280, 360]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      const axe = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]);
      expect((await axe.analyze()).violations).toEqual([]);
      if (process.env.APOLLO_F22C_SHOTS) {
        await page.screenshot({
          path: join(process.env.APOLLO_F22C_SHOTS, `${name}-${width}.png`),
          fullPage: true,
        });
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  };

  await page.goto("/app/reservaciones/nueva");
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  const transferChoice = page.getByRole("radio", { name: "Traslado", exact: true });
  const excursionChoice = page.getByRole("radio", { name: "Excursión", exact: true });
  await expect(transferChoice).not.toBeChecked();
  await expect(excursionChoice).not.toBeChecked();
  await excursionChoice.focus();
  await page.keyboard.press("Space");
  await expect(excursionChoice).toBeChecked();

  await page.getByRole("combobox", { name: "Excursión", exact: true }).selectOption(EXCURSION_ID);
  await page.getByLabel("Fecha de excursión").fill(EXCURSION_DATE);
  await page.getByLabel("Turno", { exact: true }).selectOption(SHIFT_ID);
  await page.getByLabel("Proveedor", { exact: true }).selectOption(SUPPLIERS[0].id);
  await page.getByLabel("Alojamiento", { exact: true }).selectOption(LODGING_ID);
  await page.getByLabel("Nombre completo del titular").fill("Pasajera de prueba");
  await page.getByLabel("Correo electrónico").fill("pasajera@example.invalid");
  await page.getByRole("radio", { name: /Oficina/ }).check();
  await page.getByLabel("Detalles", { exact: true }).fill("Muestra interna de circuito");
  const pickupTime = page.getByLabel("Hora de recogida", { exact: true });
  const pickupLocation = page.getByLabel("Lugar de recogida", { exact: true });
  await expect(pickupTime).toHaveValue("07:30");
  await expect(pickupTime).toHaveAttribute("readonly", "");
  await expect(pickupLocation).toHaveValue("Lobby principal");
  await snapshot("alta-recogida");

  const children = page.getByLabel("Niños", { exact: true });
  await children.fill("1");
  await expect(children).toHaveAttribute("aria-invalid", "true");
  await expect(children).toHaveAccessibleDescription(/no admite niños|no permite niños/i);
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  expect(fixture.writes).toHaveLength(0);
  await snapshot("alta-error-ninos");
  await children.fill("0");

  await page.getByLabel("Modificar hora de recogida").check();
  await pickupTime.fill("07:45");
  await page.getByLabel("Proveedor", { exact: true }).selectOption(SUPPLIERS[1].id);
  await expect(pickupLocation).toHaveValue("Entrada exterior");
  await expect(pickupTime).toHaveValue("07:45");
  await page.getByLabel("Confirmo guardar esta excursión con tarifa pendiente").check();
  await page.route(
    "**/api/apollo/v1/reservations",
    (route) =>
      route.fulfill({
        status: 409,
        json: {
          error: { code: "supplier_rate_reason_required", message: "No hay tarifa acordada." },
        },
      }),
    { times: 1 },
  );
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await page.getByLabel(/Motivo para asignar el proveedor/).fill("Servicio urgente");
  await snapshot("reserva-sin-tarifa");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await page.getByRole("link", { name: "Ver", exact: true }).click();
  expect(fixture.writes[0].excursion).toMatchObject({ supplier_reason: "Servicio urgente" });
  expect(fixture.writes[0].excursion.pickup).toEqual({ time: "07:45", location: null });
  await page.getByRole("link", { name: "Editar", exact: true }).click();
  await expect(page.getByLabel("Proveedor", { exact: true })).toHaveValue(SUPPLIERS[1].id);
  await expect(pickupTime).toHaveValue("07:45");
  // Only the time is overridden and shows its help; both checkboxes still share a line.
  const timeBox = await page.getByLabel("Modificar hora de recogida").boundingBox();
  const locationBox = await page.getByLabel("Modificar lugar de recogida").boundingBox();
  expect(timeBox?.y).toBeGreaterThan(0);
  expect(Math.abs((timeBox?.y ?? 0) - (locationBox?.y ?? 0))).toBeLessThan(1);
  await snapshot("edicion-proveedor");

  await page.getByLabel("Modificar hora de recogida").uncheck();
  await expect(pickupTime).toHaveValue("08:10");
  await page.getByLabel("Detalles", { exact: true }).fill("Muestra interna ampliada");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByText("Muestra interna ampliada", { exact: true })).toBeVisible();
  expect(fixture.writes[1].excursion.pickup).toEqual({ time: null, location: null });
  await page.getByRole("button", { name: "Historial" }).click();
  await expect(
    page.getByText(/Muestra interna de circuito.*Muestra interna ampliada/),
  ).toBeVisible();
  await snapshot("historial");
  await page.getByRole("button", { name: "Historial", exact: true }).click();
  const voucher = page.locator(".voucher-card");
  await expect(voucher.getByText("Entrada exterior")).toBeVisible();
  await expect(voucher).not.toContainText("Operador Costa Clara");
  await expect(voucher).not.toContainText("Muestra interna ampliada");
  await snapshot("detalle");
  await page.getByRole("link", { name: "Volver al listado" }).click();
  await page.getByLabel("Tipo de reserva", { exact: true }).selectOption("excursion");
  await expect(page).toHaveURL(/type=excursion/);
  await expect(
    page.getByRole("row", { name: /R-EX-001.*Excursión.*Isla Serena.*Mañana/ }),
  ).toBeVisible();
  await snapshot("listado");
  expect(failures).toEqual([]);
});

async function startExcursion(page: Page, adults: string) {
  await page.goto("/app/reservaciones/nueva");
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  await page.getByRole("radio", { name: "Excursión", exact: true }).check();
  await expect(page.getByText(/para consultar las tarifas\.$/)).toBeVisible();
  await page.getByRole("combobox", { name: "Excursión", exact: true }).selectOption(EXCURSION_ID);
  await page.getByLabel("Fecha de excursión").fill(EXCURSION_DATE);
  await page.getByLabel("Turno", { exact: true }).selectOption(SHIFT_ID);
  await page.getByLabel("Nombre completo del titular").fill("Pasajera de prueba");
  await page.getByLabel("Correo electrónico").fill("pasajera@example.invalid");
  await page.getByRole("radio", { name: /Oficina/ }).check();
  await page.getByLabel("Adultos", { exact: true }).fill(adults);
}

/** Accessible and without horizontal overflow at both sizes, with an optional picture of each. */
async function inspectRates(page: Page, name: string) {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    const axe = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]);
    expect((await axe.analyze()).violations).toEqual([]);
    if (process.env.APOLLO_F23D_SHOTS) {
      await page.screenshot({
        path: join(process.env.APOLLO_F23D_SHOTS, `${name}-${width}.png`),
        fullPage: true,
      });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test("chooses a unit rate with the keyboard and asks again when the edit or the server invalidates it", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const fixture = await installExcursionReservationBackend(page);
  fixture.setRates([personExcursionRate, unitExcursionRate]);
  await startExcursion(page, "3");
  const save = page.getByRole("button", { name: "Guardar", exact: true });
  const person = page.getByRole("radio", { name: /Por persona · Todos los turnos · USD/ });
  const unit = page.getByRole("radio", { name: /Por unidad · Mañana.*USD/ });
  await expect(person).not.toBeChecked();
  await expect(unit).not.toBeChecked();
  await expect(page.getByLabel(/Confirmo guardar esta excursión/)).toHaveCount(0);
  await inspectRates(page, "opciones");

  await person.focus();
  await page.keyboard.press("ArrowDown");
  await expect(unit).toBeChecked();
  await page.keyboard.press("Tab");
  const units = page.getByLabel("Cantidad de unidades");
  await expect(units).toBeFocused();
  await expect(units).toHaveValue("2");
  await page.keyboard.press("ArrowUp");
  await expect(units).toHaveValue("3");
  await expect(page.getByText("Total estimado: 360.00 USD")).toBeVisible();
  await expect(page.getByText("Total estimado: 285.00 USD")).toBeVisible();
  await inspectRates(page, "unidades");
  await units.fill("1");
  await save.click();
  await expect(units).toBeFocused();
  await expect(units).toHaveAttribute("aria-invalid", "true");
  expect(fixture.writes).toHaveLength(0);
  await units.fill("3");
  await expect(page.getByText("Total estimado: 360.00 USD")).toBeVisible();
  await save.click();
  await page.getByRole("link", { name: "Ver", exact: true }).click();
  expect(fixture.writes[0].excursion.rate).toEqual({
    choice: "authorized",
    id: UNIT_RATE_ID,
    revision: 1,
    units: 3,
  });
  const breakdown = page.getByRole("table", { name: "Desglose del precio" });
  await expect(
    breakdown.getByRole("row", { name: /Buggy.*3.*120\.00 USD.*360\.00 USD/ }),
  ).toBeVisible();
  await expect(page.locator(".voucher-card")).toBeVisible();
  await expect(page.locator(".voucher-card")).not.toContainText(/360|Buggy|USD/);
  await inspectRates(page, "detalle");

  await page.getByRole("link", { name: "Editar", exact: true }).click();
  await expect(page.getByText(/3 × Buggy · 360\.00 USD$/)).toBeVisible();
  await page.getByLabel("Adultos", { exact: true }).fill("5");
  await expect(page.getByText(/^Cambiaron datos que afectan el precio/)).toBeVisible();
  await expect(person).not.toBeChecked();
  await save.click();
  expect(fixture.writes).toHaveLength(1);
  await person.check();
  await page.getByLabel("Detalles", { exact: true }).fill("Texto que se conserva");
  fixture.rejectNextWrite("rate_changed");
  await save.click();
  await expect(page.getByText(/^La tarifa que habías elegido cambió/).first()).toBeVisible();
  await expect(person).not.toBeChecked();
  await expect(page.getByLabel("Detalles", { exact: true })).toHaveValue("Texto que se conserva");
  await inspectRates(page, "conflicto");
  await person.check();
  await save.click();
  await expect(breakdown.getByRole("row", { name: /Adulto.*5.*475\.00 USD/ })).toBeVisible();
  expect(fixture.writes[1].excursion.rate).toEqual({
    choice: "authorized",
    id: PERSON_RATE_ID,
    revision: 1,
  });
  await page.getByRole("button", { name: "Historial" }).click();
  await expect(page.getByText(/360\.00 USD → 475\.00 USD/)).toBeVisible();
  await inspectRates(page, "historial");
  const stored = await page.evaluate(() =>
    // Without the host: its random port may contain the same digits as a price.
    JSON.stringify([
      location.pathname + location.search + location.hash,
      history.state,
      { ...localStorage },
      { ...sessionStorage },
    ]),
  );
  expect(stored).not.toMatch(/475|360\.00|Pasajera/);
});

test("creates excursions with a person rate and with the rate pending", async ({ page }) => {
  test.setTimeout(60_000);
  const fixture = await installExcursionReservationBackend(page);
  fixture.setRates([personExcursionRate]);
  await startExcursion(page, "2");
  await page.getByLabel("Infantes", { exact: true }).fill("1");
  await page.getByRole("radio", { name: /Por persona/ }).check();
  await expect(page.getByText("Total: pendiente de regla")).toBeVisible();
  await page.getByLabel("Infantes", { exact: true }).fill("0");
  const person = page.getByRole("radio", { name: /Por persona/ });
  await expect(person).not.toBeChecked();
  await person.check();
  await expect(page.getByText("Total estimado: 190.00 USD")).toBeVisible();
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByRole("link", { name: "Ver", exact: true })).toBeVisible();
  expect(fixture.writes[0].excursion.rate).toEqual({
    choice: "authorized",
    id: PERSON_RATE_ID,
    revision: 1,
  });

  fixture.setRates([]);
  await startExcursion(page, "2");
  const confirm = page.getByLabel("Confirmo guardar esta excursión con tarifa pendiente");
  await expect(confirm).not.toBeChecked();
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  expect(fixture.writes).toHaveLength(1);
  await inspectRates(page, "sin-tarifa");
  await confirm.check();
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByRole("link", { name: "Ver", exact: true })).toBeVisible();
  expect(fixture.writes[1].excursion.rate).toEqual({ choice: "pending" });
});

function decodeUtf16BeHex(hex: string): string {
  const bytes = Buffer.from(hex, "hex");
  let result = "";
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    result += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
  }
  return result;
}

function parseToUnicodeCMap(cmapText: string): Map<string, string> {
  const map = new Map<string, string>();
  const charBlocks = cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g);
  for (const block of charBlocks) {
    for (const entry of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      map.set(entry[1].toUpperCase(), decodeUtf16BeHex(entry[2]));
    }
  }
  const rangeBlocks = cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g);
  for (const block of rangeBlocks) {
    const lines = block[1].split(/\r?\n/);
    for (const line of lines) {
      const simple = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/.exec(line);
      if (simple) {
        const start = Number.parseInt(simple[1], 16);
        const end = Number.parseInt(simple[2], 16);
        let target = Number.parseInt(simple[3], 16);
        const width = simple[1].length;
        for (let cid = start; cid <= end; cid += 1) {
          map.set(cid.toString(16).toUpperCase().padStart(width, "0"), String.fromCharCode(target));
          target += 1;
        }
        continue;
      }
      const arrayMatch = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([^\]]+)\]/.exec(line);
      if (arrayMatch) {
        const start = Number.parseInt(arrayMatch[1], 16);
        const width = arrayMatch[1].length;
        const targets = [...arrayMatch[3].matchAll(/<([0-9A-Fa-f]+)>/g)];
        targets.forEach((t, idx) => {
          map.set(
            (start + idx).toString(16).toUpperCase().padStart(width, "0"),
            decodeUtf16BeHex(t[1]),
          );
        });
      }
    }
  }
  return map;
}

/** Where a printed line breaks depends on the fonts of each system. */
function withoutSpaces(text: string) {
  return text.replace(/\s/g, "");
}

function inspectGeneratedPdf(pdfBuffer: Buffer): { pageCount: number; text: string } {
  const raw = pdfBuffer.toString("latin1");
  const objHeaderRe = /(\d+)\s+0\s+obj\b([\s\S]*?)endobj/g;
  const objects = new Map<number, { header: string; inflated: string }>();

  for (const match of raw.matchAll(objHeaderRe)) {
    const objId = Number.parseInt(match[1], 10);
    const body = match[2];
    let inflated = "";
    const streamMarker = body.indexOf("stream");
    const endStreamMarker = body.lastIndexOf("endstream");
    if (streamMarker !== -1 && endStreamMarker > streamMarker) {
      let dataStart = streamMarker + "stream".length;
      if (body[dataStart] === "\r" && body[dataStart + 1] === "\n") {
        dataStart += 2;
      } else if (body[dataStart] === "\n") {
        dataStart += 1;
      }
      const objOffsetInRaw = (match.index ?? 0) + match[0].indexOf(body);
      const streamBytes = pdfBuffer.subarray(
        objOffsetInRaw + dataStart,
        objOffsetInRaw + endStreamMarker,
      );
      if (body.includes("/FlateDecode")) {
        try {
          inflated = inflateSync(streamBytes).toString("latin1");
        } catch {
          inflated = streamBytes.toString("latin1");
        }
      } else {
        inflated = streamBytes.toString("latin1");
      }
    }
    objects.set(objId, { header: body, inflated });
  }

  const cmapsByObjId = new Map<number, Map<string, string>>();
  for (const [objId, obj] of objects) {
    if (obj.inflated.includes("beginbfchar") || obj.inflated.includes("beginbfrange")) {
      cmapsByObjId.set(objId, parseToUnicodeCMap(obj.inflated));
    }
  }

  const fontObjToCMap = new Map<number, Map<string, string>>();
  for (const [objId, obj] of objects) {
    const toUni = /\/ToUnicode\s+(\d+)\s+0\s+R/.exec(obj.header);
    if (toUni) {
      const cmap = cmapsByObjId.get(Number.parseInt(toUni[1], 10));
      if (cmap) fontObjToCMap.set(objId, cmap);
    }
  }

  const pageObjects = [...objects.values()].filter((obj) =>
    /\/Type\s*\/Page\b(?!s)/.test(obj.header),
  );
  const chunks: string[] = [];

  for (const pageObj of pageObjects) {
    const fontAliases = new Map<string, Map<string, string>>();
    for (const fontRef of pageObj.header.matchAll(/\/(F\d+)\s+(\d+)\s+0\s+R/g)) {
      const cmap = fontObjToCMap.get(Number.parseInt(fontRef[2], 10));
      if (cmap) fontAliases.set(fontRef[1], cmap);
    }
    const contentIds: number[] = [];
    const singleContent = /\/Contents\s+(\d+)\s+0\s+R/.exec(pageObj.header);
    if (singleContent) {
      contentIds.push(Number.parseInt(singleContent[1], 10));
    } else {
      const multiContent = /\/Contents\s*\[([^\]]+)\]/.exec(pageObj.header);
      if (multiContent) {
        for (const ref of multiContent[1].matchAll(/(\d+)\s+0\s+R/g)) {
          contentIds.push(Number.parseInt(ref[1], 10));
        }
      }
    }

    for (const cid of contentIds) {
      const content = objects.get(cid)?.inflated ?? "";
      let activeCMap: Map<string, string> | undefined;
      for (const token of content.matchAll(
        /\/(F\d+)\s+[\d.]+\s+Tf|<([0-9A-Fa-f]+)>|\(([^()]*)\)/g,
      )) {
        if (token[1]) {
          activeCMap = fontAliases.get(token[1]);
        } else if (token[2] && activeCMap) {
          const hex = token[2].toUpperCase();
          for (let i = 0; i + 4 <= hex.length; i += 4) {
            chunks.push(activeCMap.get(hex.slice(i, i + 4)) ?? "");
          }
        } else if (token[3]) {
          chunks.push(token[3]);
        }
      }
      chunks.push("\n");
    }
  }

  return {
    pageCount: pageObjects.length,
    text: chunks.join("").replace(/\s+/g, " "),
  };
}

test("arrival reservations: list, Tarifa pendiente tray, create B2B with -04:00, detail & voucher print isolation, axe WCAG AA, 320px dark/light and role isolation", async ({
  page,
  baseURL,
}, testInfo) => {
  const errors: string[] = [];
  const external: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).origin !== new URL(baseURL ?? "http://127.0.0.1:4173").origin) {
      external.push(req.url());
    }
  });
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  const backend = await installMockReservationsBackend(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/reservaciones?view=list");
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  await expect(page.getByRole("heading", { name: "Reservaciones" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Elena Navarro" })).toBeVisible();
  await expect(page.getByText("55.00 USD")).toBeVisible();
  const multiRowInList = page.getByRole("row", { name: /R-0004/ });
  await expect(multiRowInList.getByRole("link", { name: "Editar" })).toBeVisible();

  await testInfo.attach("reservations-list-1440.png", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });

  // Search by holder with a space and submit with Enter
  await page.getByLabel("Buscar por").selectOption("holder");
  const searchText = page.getByLabel("Texto a buscar");
  await searchText.fill("Elena Navarro");
  await searchText.press("Enter");
  await expect(page.getByText(/resultados de todas las fechas/)).toBeVisible();
  await expect(page.getByRole("cell", { name: "Elena Navarro" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Roberto Díaz" })).toHaveCount(0);
  expect(page.url()).not.toContain("holder");
  expect(page.url()).not.toContain("Elena");
  await page.getByRole("button", { name: "Quitar búsqueda" }).click();

  // Switch to pending rate tray
  await page.getByRole("button", { name: "Tarifa pendiente" }).click();
  await expect(page.getByRole("cell", { name: "Roberto Díaz" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Elena Navarro" })).toHaveCount(0);

  // Navigate to Create B2B
  await page.getByRole("link", { name: "Nueva reservación" }).click();
  await expect(page.getByRole("heading", { name: "Nueva reservación", exact: true })).toBeVisible();
  await page.getByRole("radio", { name: "Traslado", exact: true }).check();
  await page.getByLabel("Origen").selectOption(AIRPORT_ID);
  await page.getByLabel("Hotel o alojamiento de destino").selectOption(LODGING_ID);
  await page.getByLabel("Nombre completo del titular").fill("Carlos Valdés");
  await page.getByLabel("Correo electrónico (opcional)").fill("carlos@example.com");
  await page.getByLabel("Idioma del pasajero").fill("fr");
  await page.getByLabel("Agencia aplicable").selectOption(AGENCY_ID);
  await page.getByLabel(/Referencia de la agencia/).fill("AG-2026-99");
  await page.getByLabel("Notas públicas (visibles en el voucher)").fill("Bienvenido Carlos.");
  await page.getByLabel("Notas internas (nunca salen en el voucher)").fill("NOTA SECRETA E2E");
  await page.getByRole("radio", { name: /Van Ejecutiva/ }).click();
  await page.getByRole("button", { name: "Guardar" }).click();

  await expect(page.getByRole("heading", { name: /Reservación registrada: R-0099/ })).toBeVisible();
  await page.getByRole("link", { name: "Ver", exact: true }).click();

  // Detail + Voucher isolation + print media verification
  await expect(page.getByRole("heading", { name: "Reservación R-0099" })).toBeVisible();
  await expect(page.getByText("fr", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Historial" }).click();
  const historyPanel = page.locator(".catalog-history-panel");
  await expect(historyPanel).toBeVisible();

  const voucherArticle = page.getByRole("article", { name: "R-0099" });
  await expect(voucherArticle).toContainText("Bienvenido Carlos.");
  await expect(voucherArticle).not.toContainText("NOTA SECRETA E2E");
  await expect(page.getByRole("banner")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Navegación de negocio" })).toBeVisible();
  await expect(page.getByRole("contentinfo")).toBeVisible();
  await expect(page.getByText("55.00 USD", { exact: true })).toBeVisible();
  await expect(voucherArticle.getByText("carlos@example.com", { exact: true })).toBeVisible();

  await page.emulateMedia({ media: "print" });
  await expect(voucherArticle).toBeVisible();
  await expect(page.getByRole("banner")).not.toBeVisible();
  await expect(page.locator("header.app-header")).not.toBeVisible();
  await expect(page.getByRole("navigation", { name: "Navegación de negocio" })).not.toBeVisible();
  await expect(page.locator("nav.sidebar-nav")).not.toBeVisible();
  await expect(page.getByText("Cerrar sesión")).not.toBeVisible();
  await expect(page.getByRole("contentinfo")).not.toBeVisible();
  await expect(page.locator("footer")).not.toBeVisible();
  await expect(page.getByText("55.00 USD", { exact: true })).not.toBeVisible();
  // The holder's contact belongs to the voucher; the copy in the internal detail stays hidden.
  await expect(
    page.getByText("carlos@example.com", { exact: true }).filter({ visible: true }),
  ).toHaveCount(1);
  await expect(page.getByText("NOTA SECRETA E2E")).not.toBeVisible();
  await expect(historyPanel).not.toBeVisible();
  const printScreenshot = await page.screenshot({
    path: testInfo.outputPath("reservations-voucher-print.png"),
    fullPage: true,
  });
  await testInfo.attach("reservations-voucher-print.png", {
    body: printScreenshot,
    contentType: "image/png",
  });
  await page.emulateMedia({ media: "screen" });

  // Multi-page voucher PDF verification (position: absolute must paginate instead of clipping)
  await page.getByRole("link", { name: "Volver al listado" }).click();
  await expect(page.getByRole("heading", { name: "Reservaciones" })).toBeVisible();
  const longRow = page.getByRole("row", { name: /R-0003/ });
  await longRow.getByRole("link", { name: "Ver", exact: true }).click();
  const longVoucher = page.getByRole("article", { name: "R-0003" });
  await expect(longVoucher).toContainText(LAST_LONG_VOUCHER_MEMBER);
  await expect(longVoucher).toContainText("Indicacion operativa 16:");
  await page.emulateMedia({ media: "print" });
  const pdfBuffer = await page.pdf({ format: "A4" });
  await page.emulateMedia({ media: null });
  await testInfo.attach("reservations-voucher-multipage.pdf", {
    body: pdfBuffer,
    contentType: "application/pdf",
  });
  const pdfReport = inspectGeneratedPdf(pdfBuffer);
  expect(pdfReport.pageCount).toBeGreaterThan(1);
  expect(withoutSpaces(pdfReport.text)).toContain(withoutSpaces(LAST_LONG_VOUCHER_MEMBER));
  expect(withoutSpaces(pdfReport.text)).toContain(withoutSpaces("Indicacion operativa 16:"));
  expect(withoutSpaces(pdfReport.text)).not.toContain(withoutSpaces("NOTA SECRETA R0003"));
  expect(withoutSpaces(pdfReport.text)).not.toContain(withoutSpaces("Cerrar sesión"));
  expect(withoutSpaces(pdfReport.text)).not.toContain(withoutSpaces("85.00 USD"));

  // Accessibility + 320px dark mode check
  await page.getByRole("link", { name: "Volver al listado" }).click();
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await page.setViewportSize({ width: 320, height: 800 });
  await expect(page.getByRole("heading", { name: "Reservaciones" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const axe320Dark = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe320Dark.violations).toEqual([]);

  await testInfo.attach("reservations-list-320-dark.png", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });

  // Switch profile to Sales -> denied with zero requests
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByLabel("Perfil").selectOption(salesMembership.id);
  await expect(page.getByRole("heading", { name: "Sin permiso para esta sección" })).toBeVisible();
  expect(backend.getSalesRequestsCount()).toBe(0);

  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

test("creates inbound and outbound routes and replaces a saved route at 360px", async ({
  page,
}) => {
  const backend = await installMockReservationsBackend(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/app/reservaciones/nueva");
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  await page.getByRole("radio", { name: "Traslado", exact: true }).check();
  await page.getByRole("button", { name: "Añadir ruta" }).click();
  const arrival = page.getByRole("group", { name: "Ruta 1", exact: true });
  const departure = page.getByRole("group", { name: "Ruta 2", exact: true });
  await expect(departure).toBeFocused();
  await arrival.getByLabel("Origen", { exact: true }).selectOption(AIRPORT_ID);
  await arrival.getByLabel("Hotel o alojamiento de destino").selectOption(LODGING_ID);
  await departure.getByLabel("Origen", { exact: true }).selectOption("lodging");
  await departure.getByLabel("Lugar de origen", { exact: true }).selectOption(LODGING_ID);
  await departure.getByLabel("Tipo de lugar de destino").selectOption("airport");
  await departure.getByLabel("Lugar de destino", { exact: true }).selectOption(AIRPORT_ID);
  await page.getByLabel("Nombre completo del titular").fill("Titular sintético");
  await page.getByLabel("Agencia aplicable").selectOption(AGENCY_ID);
  await page.getByLabel(/Referencia de la agencia/).fill("F21C-1");
  await arrival.getByRole("radio", { name: /Van Ejecutiva/ }).check();
  await departure.getByRole("radio", { name: /Van Ejecutiva/ }).check();
  await expect(arrival.getByText("Tipo de ruta · Llegada")).toBeVisible();
  await expect(departure.getByText("Tipo de ruta · Salida")).toBeVisible();
  expect(backend.directions).toEqual(expect.arrayContaining(["arrival", "departure"]));
  await expect(arrival.getByLabel(/salida del vuelo/)).toHaveCount(0);
  const pickupDate = await departure.getByLabel("Fecha de recogida", { exact: true }).inputValue();
  await departure.getByLabel("Fecha de salida del vuelo (opcional)").fill(pickupDate);
  await departure.getByLabel("Hora de salida del vuelo (opcional)").fill("23:55");
  const verifyResponsive = async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const scan = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(scan.violations).toEqual([]);
  };
  await verifyResponsive();
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await page.getByRole("link", { name: "Ver", exact: true }).click();
  await expect(
    page.getByRole("article", { name: "R-0099" }).locator(".voucher-route-card"),
  ).toHaveCount(2);
  await expect(page.getByRole("article", { name: "R-0099" })).toContainText(
    /Fecha y hora de salida del vuelo.*23:55/,
  );

  await page.getByRole("link", { name: "Volver al listado" }).click();
  await page
    .getByRole("row", { name: /R-0004/ })
    .getByRole("link", { name: "Editar" })
    .click();
  await expect(page).toHaveURL(new RegExp(`${MULTI_ROUTE_ID}/editar`));
  await page.getByRole("button", { name: "Quitar Ruta 2" }).click();
  await expect(page.getByText(/se retirará de Operaciones al guardar/)).toBeVisible();
  await page.getByRole("button", { name: "Deshacer" }).click();
  await expect(page.getByRole("group", { name: "Ruta 2", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Quitar Ruta 2" }).click();
  await page.getByRole("button", { name: "Añadir ruta" }).click();
  await departure.getByLabel("Origen", { exact: true }).selectOption(AIRPORT_ID);
  await departure.getByLabel("Hotel o alojamiento de destino").selectOption(LODGING_ID);
  await departure.getByRole("radio", { name: /Van Ejecutiva/ }).check();
  await verifyResponsive();
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Reservación R-0004" })).toBeVisible();
  expect(backend.revisions).toHaveLength(1);
  expect(backend.revisions[0].routes).toEqual([
    expect.objectContaining({
      id: "88888888-8888-4888-8888-888888888884",
      rate: { choice: "keep" },
      lead_name: null,
    }),
    expect.not.objectContaining({ id: expect.any(String) }),
  ]);
  await verifyResponsive();
});

test("the voucher shows the travelers of a route only when it changes them", async ({ page }) => {
  await installMockReservationsBackend(page);
  await page.goto(`/app/reservaciones/${MULTI_ROUTE_ID}`);
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  const routes = page.locator(".voucher-card .voucher-route-card");
  await expect(routes).toHaveCount(2);
  for (const width of [1440, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(routes.nth(0)).not.toContainText(/Encargado|Pasajeros/);
    await expect(routes.nth(1)).toContainText(/EncargadoEncargada sintética.*Pasajeros3 adultos/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const scan = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(scan.violations).toEqual([]);
  }
});

test("suspends, reactivates with a new date and cancels with accessible dialogs at desktop and 360 px", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const backend = await installMockReservationsBackend(page);
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  const snapshot = async (name: string) => {
    for (const width of [1280, 360]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(axe.violations).toEqual([]);
      if (process.env.APOLLO_F25B_SHOTS) {
        await page.screenshot({
          path: join(process.env.APOLLO_F25B_SHOTS, `${name}-${width}.png`),
          fullPage: !name.startsWith("dialogo"),
        });
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  };
  const dialog = page.getByRole("alertdialog");
  const voucher = page.locator(".voucher-card");

  await page.goto("/app/reservaciones?all_dates=1");
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  await page
    .getByRole("row", { name: /R-0001/ })
    .getByRole("link", { name: "Ver", exact: true })
    .click();

  // Keyboard only: open, leave with Escape, reopen and confirm.
  const suspend = page.getByRole("button", { name: "Suspender", exact: true });
  await suspend.focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByLabel("Motivo interno (opcional)")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(suspend).toBeFocused();
  await page.keyboard.press("Enter");
  await dialog.getByLabel("Motivo interno (opcional)").fill("Vuelo aplazado por la aerolínea");
  await snapshot("dialogo-suspender");
  await dialog.getByRole("button", { name: "Suspender", exact: true }).click();
  await expect(page.getByText(/R-0001 quedó suspendida/)).toBeFocused();
  await expect(voucher.getByText("Suspendida", { exact: true })).toBeVisible();
  await expect(voucher).not.toContainText("Vuelo aplazado");
  await snapshot("detalle-suspendida");

  await page.getByRole("link", { name: "Reactivar", exact: true }).click();
  await expect(page).toHaveURL(/\/reactivar$/);
  await expect(page.getByText("Cambia la programación para reactivar")).toBeVisible();
  const submit = page.getByRole("button", { name: "Guardar y reactivar" });
  await expect(page.getByText(/Esta es la tarifa guardada/)).toBeVisible();
  await submit.click();
  const date = page.getByLabel("Fecha de llegada", { exact: true });
  await expect(date).toBeFocused();
  await expect(date).toHaveAccessibleDescription(/es la misma que tenía al suspenderse/);
  await snapshot("reactivar-error");
  await date.fill("2027-03-10");
  await page.getByRole("radio", { name: /Van Ejecutiva/ }).check();
  await submit.click();
  await expect(page.getByRole("heading", { name: "Reservación R-0001" })).toBeVisible();
  await expect(voucher.getByText("Suspendida", { exact: true })).toHaveCount(0);
  await expect(page.getByText(/10 mar.* 2027/).first()).toBeVisible();

  await page.getByRole("button", { name: "Cancelar reserva" }).click();
  await expect(dialog.getByText(/Esta acción es definitiva/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancelar", exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancelar reserva" }).click();
  await expect(dialog.getByLabel("Motivo interno *")).toBeFocused();
  await snapshot("dialogo-cancelar");
  await dialog.getByLabel("Motivo interno *").fill("El pasajero desistió");
  await dialog.getByRole("button", { name: "Cancelar reserva" }).click();
  await expect(page.getByText(/R-0001 quedó cancelada/)).toBeFocused();
  await expect(voucher.getByText("Cancelada", { exact: true })).toBeVisible();
  await expect(voucher).not.toContainText("desistió");
  await expect(page.getByRole("button", { name: "Cancelar reserva" })).toHaveCount(0);
  await snapshot("detalle-cancelada");
  expect(backend.statusCommands.map(({ action }) => action)).toEqual([
    "suspend",
    "reactivate",
    "reactivate",
    "cancel",
  ]);
  expect(backend.statusCommands[0].body.reason).toBe("Vuelo aplazado por la aerolínea");
  expect(backend.statusCommands[3].body.reason).toBe("El pasajero desistió");

  await page.getByRole("link", { name: "Volver al listado" }).click();
  await page.getByRole("button", { name: "Todas las fechas" }).click();
  await page.getByRole("button", { name: "Suspender R-0002" }).click();
  await dialog.getByRole("button", { name: "Suspender", exact: true }).click();
  await expect(page.getByRole("row", { name: /R-0002.*Suspendida/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /R-0001.*Cancelada/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /R-0003.*Vigente/ })).toBeVisible();
  await snapshot("listado-vigencias");

  await page.getByRole("button", { name: "Pendientes de reprogramación" }).click();
  await expect(page).toHaveURL(/status=suspended/);
  await expect(page.getByRole("row", { name: /R-000/ })).toHaveCount(1);
  expect(failures).toEqual([]);
});

test("restores an earlier version via field-by-field comparison with axe and 360px layout", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const backend = await installMockReservationsBackend(page);
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  const snapshot = async (name: string, dialogOnly = false) => {
    for (const width of [1280, 360]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(axe.violations).toEqual([]);
      if (process.env.APOLLO_F25C_SHOTS) {
        await page.screenshot({
          path: join(process.env.APOLLO_F25C_SHOTS, `${name}-${width}.png`),
          fullPage: !dialogOnly,
        });
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  };

  await page.goto("/app/reservaciones?all_dates=1");
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  await page
    .getByRole("row", { name: /R-0001/ })
    .getByRole("link", { name: "Editar" })
    .click();
  const holderInput = page.getByLabel("Nombre completo del titular");
  await expect(holderInput).toHaveValue("Elena Navarro");
  await holderInput.fill("Elena Navarro Modificada");
  await page.getByLabel("Notas públicas (visibles en el voucher)").fill("Nota modificada");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();

  await expect(page.getByRole("heading", { name: "Reservación R-0001" })).toBeVisible();
  await expect(page.getByText("Elena Navarro Modificada").first()).toBeVisible();

  await page.getByRole("button", { name: "Historial", exact: true }).click();
  const restoreBtn = page.getByRole("button", { name: "Restaurar esta versión (revisión 1)" });
  await expect(restoreBtn).toBeVisible();
  await restoreBtn.click();

  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByText("Restaurar R-0001 desde la revisión 1")).toBeVisible();
  await expect(dialog.getByText(/sin borrar el historial anterior/)).toBeVisible();
  const comparisonTable = dialog.getByRole("table");
  await expect(comparisonTable.getByText("Elena Navarro Modificada").first()).toBeVisible();
  await expect(comparisonTable.getByText("Elena Navarro", { exact: true }).first()).toBeVisible();

  await dialog
    .getByLabel("Motivo interno (opcional)")
    .fill("Recuperación aprobada tras corrección");
  await snapshot("comparacion-restaurar", true);

  await dialog.getByRole("button", { name: "Confirmar restauración" }).click();
  await expect(
    page.getByText("La reservación R-0001 se restauró desde la revisión 1 (nueva revisión 3)."),
  ).toBeFocused();
  await expect(page.getByText("Restaurada desde la revisión 1")).toBeVisible();
  await expect(page.getByText(/Recuperación aprobada tras corrección/)).toBeVisible();
  const voucher = page.locator(".voucher-card");
  await expect(voucher).toContainText("Elena Navarro");
  await expect(voucher).not.toContainText("Recuperación aprobada tras corrección");
  await snapshot("historial-restaurado", false);

  expect(backend.restoreCommands).toHaveLength(1);
  expect(backend.restoreCommands[0].body).toMatchObject({
    expected_revision: 2,
    source_revision: 1,
    reason: "Recuperación aprobada tras corrección",
  });
  expect(failures).toEqual([]);
});

test.describe("calendar and search", () => {
  // The browser is already in the next day: only the business time zone gives the right one.
  test.use({ timezoneId: "Asia/Tokyo" });

  test("goes from the calendar to a day, its quick detail and a suspension, and searches", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const backend = await installMockReservationsBackend(page);
    await page.clock.install({ time: new Date("2026-12-23T20:00:00-04:00") });
    const failures: string[] = [];
    page.on("pageerror", (error) => failures.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") failures.push(message.text());
    });
    const snapshot = async (name: string, modal = false) => {
      for (const width of [1280, 360]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
        const axe = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
          .analyze();
        expect(axe.violations).toEqual([]);
        if (process.env.APOLLO_F24B_SHOTS) {
          await page.screenshot({
            path: join(process.env.APOLLO_F24B_SHOTS, `${name}-${width}.png`),
            fullPage: !modal,
          });
        }
      }
      await page.setViewportSize({ width: 1280, height: 900 });
    };

    await page.goto("/app/reservaciones");
    await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
    await expect(page.getByRole("heading", { name: "diciembre de 2026" })).toBeVisible();
    const today = page.getByRole("gridcell", { name: /23 de diciembre de 2026, hoy/ });
    await expect(today).toHaveAccessibleName(/1 traslado activo, 1 excursión activa/);
    await snapshot("mes");

    await today.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("gridcell", { name: /24 de diciembre/ })).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/month=2026-12&day=2026-12-23/);
    await expect(page.getByRole("heading", { name: /Servicios del .*23 de dic/ })).toBeFocused();
    await expect(page.getByRole("row", { name: /R-0080/ })).toContainText(
      "Sin servicio creado en Operaciones",
    );
    await snapshot("dia");

    const opener = page.getByRole("button", { name: /R-0004, 09:30/ });
    await opener.click();
    const quick = page.getByRole("dialog", { name: "Reservación R-0004" });
    await expect(quick.getByRole("article", { name: "R-0004" })).toBeVisible();
    await snapshot("detalle-rapido", true);

    await quick.getByRole("button", { name: "Suspender" }).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm.getByLabel("Motivo interno (opcional)")).toBeFocused();
    await snapshot("detalle-rapido-suspender", true);
    await confirm.getByRole("button", { name: "Suspender", exact: true }).click();
    await expect(quick.getByText(/R-0004 quedó suspendida/)).toBeFocused();
    await expect(quick.getByRole("link", { name: "Reactivar" })).toBeVisible();
    await expect(quick.getByRole("article").getByText("Suspendida")).toBeVisible();
    await snapshot("detalle-rapido-suspendida", true);
    await page.keyboard.press("Escape");
    await expect(quick).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect(today).toHaveAccessibleName(/hoy, 1 excursión activa, 1 servicio suspendido$/);
    await expect(page.getByRole("row", { name: /R-0004/ })).toContainText("Suspendida");
    await snapshot("dia-suspendida");
    expect(backend.statusCommands.map(({ action }) => action)).toEqual(["suspend"]);

    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await expect(page.getByLabel("Texto a buscar")).toBeFocused();
    await snapshot("busqueda-error");
    await page.getByLabel("Buscar por").selectOption("origin_destination");
    await page.getByLabel("Origen a buscar").fill("sol bávaro");
    await page.getByLabel("Destino a buscar").fill("punta cana");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/search_by=origin_destination/);
    await expect(page.getByRole("row", { name: /R-0004/ })).toBeVisible();
    await expect(page.getByRole("row", { name: /R-0001/ })).toHaveCount(0);
    await snapshot("busqueda-resultados");
    await page.getByLabel("Buscar por").selectOption("holder");
    await page.getByLabel("Texto a buscar").fill("Nadie");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Ninguna reservación coincide con la búsqueda")).toBeVisible();
    await snapshot("busqueda-vacia");
    expect(failures).toEqual([]);
  });

  test("prints the whole voucher from the quick detail and nothing else", async ({ page }) => {
    await installMockReservationsBackend(page);
    await page.goto("/app/reservaciones?day=2026-12-22");
    await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
    await page.getByRole("button", { name: /R-0003/ }).click();
    await expect(page.getByRole("dialog").getByRole("article")).toContainText(
      LAST_LONG_VOUCHER_MEMBER,
    );
    await page.emulateMedia({ media: "print" });
    await expect(page.getByText("Datos para el equipo")).not.toBeVisible();
    await expect(page.getByRole("heading", { name: "Reservaciones" })).not.toBeVisible();
    const report = inspectGeneratedPdf(await page.pdf({ format: "A4" }));
    expect(report.pageCount).toBeGreaterThan(1);
    expect(withoutSpaces(report.text)).toContain(withoutSpaces(LAST_LONG_VOUCHER_MEMBER));
    expect(withoutSpaces(report.text)).toContain(withoutSpaces("Indicacion operativa 16:"));
    expect(withoutSpaces(report.text)).not.toContain(withoutSpaces("NOTA SECRETA R0003"));
    expect(withoutSpaces(report.text)).not.toContain(withoutSpaces("Datos para el equipo"));
  });
});

test("downloads the voucher PDF from the detail and the quick detail, and retries after a failure", async ({
  page,
}) => {
  const backend = await installMockReservationsBackend(page);
  await page.goto("/app/reservaciones?all_dates=1");
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  await page
    .getByRole("row", { name: /R-0001/ })
    .getByRole("link", { name: "Ver", exact: true })
    .click();
  const button = page.getByRole("button", { name: "Descargar PDF" });
  backend.failNextVoucherIssue(503, {
    code: "unavailable",
    message: "Servicio de prueba no disponible.",
  });
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toHaveText("Servicio de prueba no disponible.");
  await expect(button).toBeEnabled();
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe.violations).toEqual([]);
  await page.screenshot({ path: test.info().outputPath("voucher-error.png"), fullPage: true });
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  expect(download.suggestedFilename()).toBe("voucher-R-0001.pdf");
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(backend.voucherIssues[1]).toEqual(backend.voucherIssues[0]);
  await page.screenshot({ path: test.info().outputPath("voucher-detail.png"), fullPage: true });
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/app/reservaciones?day=2026-12-22");
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  await page.getByRole("button", { name: /R-0003/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("article")).toBeVisible();
  const [quick] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("button", { name: "Descargar PDF" }).click(),
  ]);
  expect(quick.suggestedFilename()).toBe("voucher-R-0003.pdf");
  await page.screenshot({ path: test.info().outputPath("voucher-quick-detail.png") });
});

test("keeps the names of people out of the address, the history, next and storage", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await installMockReservationsBackend(page);
  // Every address the page writes, with its state, across documents.
  const written: string[] = [];
  await page.exposeFunction("recordAddress", (entry: string) => void written.push(entry));
  await page.addInitScript(() => {
    const record = (window as unknown as { recordAddress: (entry: string) => void }).recordAddress;
    for (const method of ["pushState", "replaceState"] as const) {
      const original = history[method].bind(history);
      history[method] = (state, unused, url) => {
        record(`${method} ${url ?? ""} ${JSON.stringify(state)}`);
        original(state, unused, url);
      };
    }
  });
  const searches: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    const text = url.searchParams.get("search");
    if (url.pathname === "/api/apollo/v1/reservations" && text) searches.push(text);
  });
  const expectNoName = async () => {
    expect(decodeURIComponent(page.url())).not.toMatch(/Elena|Navarro/);
    expect(
      await page.evaluate(() =>
        JSON.stringify([history.state, { ...localStorage }, { ...sessionStorage }]),
      ),
    ).not.toMatch(/Elena|Navarro/);
  };
  const chooseProfile = () => page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  const text = page.getByLabel("Texto a buscar");
  const row = (code: string) => page.getByRole("row", { name: new RegExp(code) });

  // An old address goes through the profile choice (`next`) and is never executed.
  for (const old of [
    "holder=Elena%20Navarro",
    "search_by=holder&search=Elena%20Navarro",
    "search_by=sales_contact&search=Elena%20Navarro",
  ]) {
    await page.goto(`/app/reservaciones?${old}`);
    await expect(page).toHaveURL(/\/access\?next=%2Fapp%2Freservaciones%3Fview%3Dlist$/);
    await expectNoName();
    await page.goto(`/access?next=${encodeURIComponent(`/app/reservaciones?${old}`)}`);
    await expect(page).toHaveURL(/\/access\?next=%2Fapp%2Freservaciones%3Fview%3Dlist$/);
    await expectNoName();
  }
  await chooseProfile();
  await expect(page).toHaveURL(/\/app\/reservaciones\?view=list$/);
  await expect(row("R-0002")).toBeVisible();
  await expect(text).toHaveValue("");
  expect(searches).toEqual([]);

  for (const criterion of ["holder", "sales_contact"]) {
    await page.getByLabel("Buscar por").selectOption(criterion);
    await text.fill("Elena Navarro");
    await text.press("Enter");
    await expect(page.getByText(/todas las fechas/).first()).toBeVisible();
    await expect.poll(() => searches.length).toBeGreaterThan(0);
    expect(searches.splice(0)).toEqual(["Elena Navarro"]);
    await expectNoName();

    // Another criterion starts empty, so the name cannot be sent to the address with it.
    await page.getByLabel("Buscar por").selectOption("code");
    await expect(text).toHaveValue("");
    await text.fill("R-0001");
    await text.press("Enter");
    await expect(page).toHaveURL(/search_by=code&search=R-0001$/);
    await expect(row("R-0001")).toBeVisible();
    await expectNoName();
    searches.length = 0;
  }

  // Opening a reservation and coming back forgets the name instead of bringing it back.
  await page.getByLabel("Buscar por").selectOption("holder");
  await text.fill("Elena Navarro");
  await text.press("Enter");
  await expect(page).toHaveURL(/\?view=list$/);
  await row("R-0001").getByRole("link", { name: "Ver", exact: true }).click();
  await expect(page.getByRole("link", { name: "Volver al listado" })).toBeVisible();
  await expectNoName();
  await page.goBack();
  await expect(page).toHaveURL(/\?view=list$/);
  await expect(text).toHaveValue("");
  await expect(row("R-0002")).toBeVisible();
  await expectNoName();

  // A reload loses the search too, and `next` never carries it.
  await page.getByLabel("Buscar por").selectOption("holder");
  await text.fill("Elena Navarro");
  await text.press("Enter");
  await expect(row("R-0002")).toHaveCount(0);
  await page.reload();
  await expect(page).toHaveURL(/\/access\?next=%2Fapp%2Freservaciones%3Fview%3Dlist$/);
  await expectNoName();
  await chooseProfile();
  await expect(row("R-0002")).toBeVisible();
  await expect(text).toHaveValue("");

  expect(written.length).toBeGreaterThan(5);
  expect(decodeURIComponent(written.join("\n"))).not.toMatch(/Elena|Navarro/);
});

test("shows operational status in reservation detail (multi-route, no-show, excursion, isolated failure) at 1440 and 390 px", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));

  const checkLayout = async (shotName?: string) => {
    await page.evaluate(() => {
      document.documentElement.style.setProperty("--font-sans", "Verdana, sans-serif");
    });
    const fontFamily = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
    expect(fontFamily.toLowerCase()).toContain("verdana");
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      const axe = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]);
      expect((await axe.analyze()).violations).toEqual([]);
      if (shotName && process.env.APOLLO_F33C_SHOTS) {
        await page.screenshot({
          path: join(process.env.APOLLO_F33C_SHOTS, `${shotName}-${width}.png`),
          fullPage: true,
        });
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };

  // 1. Multi-route transfer with mixed states + no-show + isolated failure/retry
  const multiBackend = await installMockReservationsBackend(page);
  multiBackend.setRouteOperationalState("88888888-8888-4888-8888-888888888884", {
    mission: "open",
    planning_status: "assigned",
    execution_status: "completed",
  });
  multiBackend.setRouteOperationalState("88888888-8888-4888-8888-888888888885", {
    mission: "open",
    planning_status: "assigned",
    execution_status: "no_show",
  });
  await page.goto(`/app/reservaciones/${MULTI_ROUTE_ID}`);
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  await expect(page.getByText("Asignado · Completado")).toBeVisible();
  await expect(page.getByText("Asignado · No-show")).toBeVisible();
  await expect(page.getByText(/Como el servicio tiene no-show, no se puede editar/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Editar" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Suspender" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Cancelar reserva" })).toBeEnabled();
  await expect(page.locator(".voucher-card")).not.toContainText("Estado operativo");
  await checkLayout("multi-route");

  // Single-route no-show view
  multiBackend.setRouteOperationalState("88888888-8888-4888-8888-888888888881", {
    mission: "open",
    planning_status: "assigned",
    execution_status: "no_show",
  });
  await page.goto("/app/reservaciones/77777777-7777-4777-8777-777777777771");
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  await expect(page.getByText("Asignado · No-show")).toBeVisible();
  await checkLayout("no-show");

  // Isolated operational-status failure keeps full detail visible with discrete retry
  multiBackend.setOperationalFailure(true);
  await page.reload();
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  await expect(page.getByRole("heading", { name: /Reservación R-0001/ })).toBeVisible();
  await expect(page.getByText("No se pudo consultar el estado operativo.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reintentar" })).toBeVisible();
  await expect(page.locator(".voucher-card")).toBeVisible();
  await checkLayout("isolated-failure");

  multiBackend.setOperationalFailure(false);
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(page.getByText("Asignado · No-show")).toBeVisible();
  await expect(page.getByText("No se pudo consultar el estado operativo.")).toHaveCount(0);

  // 2. Excursion detail operational status
  const excBackend = await installExcursionReservationBackend(page);
  excBackend.setOperationalState({
    mission: "open",
    planning_status: "assigned",
    execution_status: "in_progress",
  });
  await page.goto("/app/reservaciones/nueva");
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  await page.getByRole("radio", { name: "Excursión", exact: true }).check();
  await page.getByRole("combobox", { name: "Excursión", exact: true }).selectOption(EXCURSION_ID);
  await page.getByLabel("Fecha de excursión").fill(EXCURSION_DATE);
  await page.getByLabel("Turno", { exact: true }).selectOption(SHIFT_ID);
  await page.getByLabel("Nombre completo del titular").fill("Pasajera Operación");
  await page.getByLabel("Correo electrónico").fill("pasajera-ops@example.invalid");
  await page.getByRole("radio", { name: /Oficina/ }).check();
  await page.getByLabel("Confirmo guardar esta excursión con tarifa pendiente").check();
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await page.getByRole("link", { name: "Ver", exact: true }).click();
  await expect(page.getByText("Asignado · En curso")).toBeVisible();
  await expect(page.getByText(/Como el servicio está en curso, no se puede editar/)).toBeVisible();
  await expect(page.locator(".voucher-card")).not.toContainText("Estado operativo");
  await checkLayout("excursion");

  expect(failures).toEqual([]);
});

test("pages through a day with many services by keyboard without overflow", async ({ page }) => {
  test.setTimeout(90_000);
  await installMockReservationsBackend(page);
  const services = Array.from({ length: 60 }, (_, index) => ({
    ...(index % 3 === 2 ? calendarExcursion : calendarTransfer),
    reservation_id: `99999999-9999-4999-8999-${String(index + 1).padStart(12, "0")}`,
    code: `R-${5001 + index}`,
    holder_name: `Titular Sintético De Nombre Extraordinariamente Largo ${index + 1}`,
    time: `${String(6 + Math.floor(index / 6)).padStart(2, "0")}:${index % 6}0`,
  }));
  // Registered after the mock backend, so it answers first for this day.
  await page.route("**/api/apollo/v1/reservations/calendar/2026-12-23*", async (route) => {
    const number = Number(new URL(route.request().url()).searchParams.get("page") ?? "1");
    await route.fulfill({
      json: {
        data: services.slice((number - 1) * 25, number * 25),
        page: number,
        has_more: number * 25 < services.length,
      },
    });
  });
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") failures.push(message.text());
  });

  await page.goto("/app/reservaciones?day=2026-12-23");
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  const rows = page.getByRole("row", { name: /R-50\d\d/ });
  const previous = page.getByRole("button", { name: "Página anterior" });
  const next = page.getByRole("button", { name: "Página siguiente" });
  const expectPage = async (number: number, first: number, count: number) => {
    await expect(page.getByText(`Página ${number}`, { exact: true })).toBeVisible();
    await expect(rows).toHaveCount(count);
    await expect(rows.first()).toContainText(`R-${first}`);
    for (const width of [1280, 360]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(axe.violations).toEqual([]);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  };

  await expectPage(1, 5001, 25);
  await expect(previous).toBeDisabled();
  // The pager follows the last service in the tab order.
  await page.getByRole("button", { name: /^R-5025, / }).focus();
  await page.keyboard.press("Tab");
  await expect(next).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/day_page=2/);
  // A keyboard user lands on the day again instead of losing their place.
  const heading = page.getByRole("heading", { name: /Servicios del .*23 de dic/ });
  await expect(heading).toBeFocused();
  await expectPage(2, 5026, 25);

  await next.focus();
  await page.keyboard.press("Enter");
  await expectPage(3, 5051, 10);
  await expect(next).toBeDisabled();

  await previous.focus();
  await page.keyboard.press("Space");
  await expect(heading).toBeFocused();
  await expectPage(2, 5026, 25);
  expect(failures).toEqual([]);
});
