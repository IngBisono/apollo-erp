import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const reservationsMembership = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "reservations",
  label: "Reservaciones Punta Cana",
  package_version: 1,
  revision: 2,
  additional_package: null,
  capabilities: ["reservations.view", "reservations.write"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const adminMembership = {
  id: "22345678-1234-1234-1234-123456789abc",
  profile: "administrator",
  label: "Administración General",
  package_version: 1,
  revision: 5,
  additional_package: null,
  capabilities: [
    "configuration.manage",
    "reservations.view",
    "operations.view",
    "administration.view",
  ],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

async function installMockIdentityApi(
  page: import("@playwright/test").Page,
  initialAuthenticated = false,
  memberships = [reservationsMembership, adminMembership],
) {
  let authenticated = initialAuthenticated;
  let csrf = "synthetic-csrf-1";
  let logoutDelayMs = 0;
  let failNextLogout = false;
  let failNextSessionRead = false;

  await page.route("**/api/apollo/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = { "Content-Type": "application/json; charset=utf-8" };

    if (url.pathname === "/api/apollo/v1/session" && request.method() === "GET") {
      if (failNextSessionRead) {
        failNextSessionRead = false;
        await route.fulfill({
          status: 503,
          headers,
          body: JSON.stringify({
            error: { code: "service_unavailable", message: "Servicio no disponible." },
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: { authenticated, csrf_token: csrf } }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/session/login" && request.method() === "POST") {
      authenticated = true;
      csrf = "synthetic-csrf-2";
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: { authenticated: true, csrf_token: csrf } }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/session/logout" && request.method() === "POST") {
      if (logoutDelayMs > 0) {
        const delay = logoutDelayMs;
        logoutDelayMs = 0;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
      if (failNextLogout) {
        failNextLogout = false;
        await route.fulfill({
          status: 503,
          headers,
          body: JSON.stringify({
            error: { code: "service_unavailable", message: "Error al cerrar sesión." },
          }),
        });
        return;
      }
      authenticated = false;
      csrf = "synthetic-csrf-3";
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: { authenticated: false, csrf_token: csrf } }),
      });
      return;
    }

    if (!authenticated) {
      await route.fulfill({
        status: 401,
        headers,
        body: JSON.stringify({
          error: { code: "unauthenticated", message: "La sesión no está autenticada." },
        }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/identity" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          data: { user_id: 7, operator_id: "alcega-rd", memberships },
        }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/identity/context" && request.method() === "GET") {
      const requestedId = request.headers()["x-apollo-membership"];
      const match = memberships.find((item) => item.id === requestedId);
      if (!match) {
        await route.fulfill({
          status: 403,
          headers,
          body: JSON.stringify({
            error: { code: "invalid_membership", message: "Membresía no válida." },
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: match }),
      });
      return;
    }

    if (
      (url.pathname === "/api/apollo/v1/reservations" ||
        url.pathname === "/api/apollo/v1/reservations/calendar" ||
        url.pathname === "/api/apollo/v1/parties/agencies") &&
      request.method() === "GET"
    ) {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: [], page: 1, has_more: false }),
      });
      return;
    }

    await route.fulfill({
      status: 404,
      headers,
      body: JSON.stringify({ error: { code: "not_found", message: "No encontrado." } }),
    });
  });

  return {
    expireSession: () => {
      authenticated = false;
    },
    setSlowLogout: (ms: number) => {
      logoutDelayMs = ms;
    },
    failNextLogoutOnce: () => {
      failNextLogout = true;
    },
    failNextSessionReadOnce: () => {
      failNextSessionRead = true;
    },
  };
}

test("protects /app routes, returns to requested route after login, switches membership and logs out", async ({
  page,
  baseURL,
}) => {
  const externalRequests: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== new URL(baseURL ?? "http://127.0.0.1:4173").origin) {
      externalRequests.push(request.url());
    }
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  const mock = await installMockIdentityApi(page, false, [reservationsMembership, adminMembership]);

  // 1. Visiting /app/reservaciones unauthenticated redirects to /access?next=...
  await page.goto("/app/reservaciones");
  await expect(page).toHaveURL(/\/access\?next=%2Fapp%2Freservaciones/);
  await expect(page.getByLabel("Correo electrónico")).toBeVisible();

  // 2. Authenticate and choose membership -> returns to /app/reservaciones.
  await page.getByLabel("Correo electrónico").fill("agente@example.invalid");
  await page.getByLabel("Contraseña", { exact: true }).fill("synthetic-pass-123");
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page.getByRole("heading", { name: "Sesión verificada" })).toBeVisible();

  await page.getByLabel("Perfil disponible").selectOption(reservationsMembership.id);
  await expect(page).toHaveURL(/\/app\/reservaciones$/);
  await expect(page.getByRole("heading", { name: "Reservaciones" })).toBeVisible();
  await expect(page.getByRole("grid")).toBeVisible();
  await expect(page).toHaveTitle("Reservaciones · Apollo Backoffice");

  // Sidebar lists Inicio, Catálogo (read-only capability reservations.view) and Reservaciones for this profile.
  const nav = page.getByRole("navigation", { name: "Navegación de negocio" });
  await expect(nav.getByRole("link", { name: "Reservaciones" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Catálogo" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Operaciones" })).toHaveCount(0);

  // 3. Navigate to /app home and inspect real context data.
  await nav.getByRole("link", { name: "Inicio" }).click();
  await expect(page).toHaveURL(/\/app$/);
  const homeHeading = page.getByRole("heading", { name: "Inicio operativo" });
  await expect(homeHeading).toBeVisible();
  await expect(homeHeading).toBeFocused();
  await expect(page).toHaveTitle("Inicio · Apollo Backoffice");
  await expect(page.getByText("alcega-rd", { exact: true })).toBeVisible();
  await expect(page.getByText("puj-01", { exact: true })).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Secciones disponibles" })
      .getByRole("link", { name: "Reservaciones" }),
  ).toBeVisible();
  await expect(page.getByText("reservations.view")).toHaveCount(0);
  await expect(page.locator("aside.business-sidebar")).not.toContainText("Operador: alcega-rd");

  // 4. Switch active profile in header -> capabilities & sidebar update and cache clears.
  await page.getByRole("banner").getByLabel("Perfil").selectOption(adminMembership.id);
  await expect(page.getByText("Cambiaste de perfil: se vació la caché")).toBeVisible();
  await expect(nav.getByRole("link", { name: "Catálogo" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Operaciones" })).toBeVisible();

  // 5. Collapse sidebar with keyboard and reopen it.
  const toggle = page.getByRole("button", { name: "Ocultar navegación lateral" });
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Mostrar navegación lateral" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(page.locator("aside.business-sidebar")).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Ocultar navegación lateral" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(page.locator("aside.business-sidebar")).toBeVisible();

  // 6. Session expiration (401) while switching membership exits /app back to /access?next=.
  mock.expireSession();
  await page.getByRole("banner").getByLabel("Perfil").selectOption(reservationsMembership.id);
  await expect(page).toHaveURL(/\/access\?next=%2Fapp/);
  await expect(page.getByLabel("Correo electrónico")).toBeVisible();

  // 7. Re-authenticate, then test slow & failed logout before succeeding cleanly.
  await page.getByLabel("Correo electrónico").fill("agente@example.invalid");
  await page.getByLabel("Contraseña", { exact: true }).fill("synthetic-pass-123");
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await page.getByLabel("Perfil disponible").selectOption(reservationsMembership.id);
  await expect(page.getByRole("heading", { name: "Inicio operativo" })).toBeVisible();

  // Failed logout keeps user out of business screens and warns session may remain open.
  mock.failNextLogoutOnce();
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await expect(page.getByRole("alert")).toContainText("seguir abierta");
  await expect(page.getByRole("heading", { name: "Inicio operativo" })).toHaveCount(0);

  // Slow retry shows explicit "Cerrando sesión…" without redirecting until POST finishes, then goes once to /access without next.
  mock.setSlowLogout(300);
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(page.getByRole("status")).toContainText("Cerrando sesión");
  await expect(page).toHaveURL(/\/app$/);

  await expect(page).toHaveURL(/\/access$/);
  await expect(page.getByLabel("Correo electrónico")).toBeVisible();

  expect(externalRequests).toEqual([]);
  expect(errors.filter((message) => !/status of (401|503)\b/.test(message))).toEqual([]);
});

test("bootstrap transient error offers Reintentar without losing route and captures screenshot", async ({
  page,
}, info) => {
  const mock = await installMockIdentityApi(page, true, [adminMembership]);
  mock.failNextSessionReadOnce();
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto("/app");
  await expect(page.getByRole("alert")).toContainText("No se pudo conectar");
  await expect(page).toHaveURL(/\/app$/);
  await page.screenshot({
    path: info.outputPath("business-bootstrap-error-1440.png"),
    fullPage: true,
  });

  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(page.getByRole("heading", { name: "Inicio operativo" })).toBeVisible();
});

test("rejects open redirect targets in /access?next= and defaults safely to /app", async ({
  page,
}) => {
  await installMockIdentityApi(page, false, [reservationsMembership]);
  await page.goto("/access?next=https%3A%2F%2Fevil.invalid%2Fsteal");
  await page.getByLabel("Correo electrónico").fill("agente@example.invalid");
  await page.getByLabel("Contraseña", { exact: true }).fill("synthetic-pass-123");
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("heading", { name: "Inicio operativo" })).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [320, 1440] as const) {
    test(`/app home screen passes WCAG 2.2 AA and has no overflow at ${width}px (${theme})`, async ({
      page,
    }, info) => {
      await page.addInitScript((value) => localStorage.setItem("apollo.appearance", value), theme);
      await page.setViewportSize({ width, height: 900 });
      await installMockIdentityApi(page, true, [adminMembership]);

      await page.goto("/app");
      await expect(page.getByRole("heading", { name: "Inicio operativo" })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      expect(
        (
          await new AxeBuilder({ page })
            .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
            .analyze()
        ).violations,
      ).toEqual([]);

      await page.screenshot({
        path: info.outputPath(`business-home-${theme}-${width}.png`),
        fullPage: true,
      });
    });
  }
}
