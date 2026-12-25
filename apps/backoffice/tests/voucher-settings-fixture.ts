import type {
  ReservationVoucherSettings,
  ReservationVoucherSettingsChange,
  ReservationVoucherSettingsInput,
} from "../src/api/reservations-api";
import { voucherDetails } from "./voucher-fixture";

/** Two drawings made for the tests. */
export const SAVED_LOGO =
  "iVBORw0KGgoAAAANSUhEUgAAALQAAABAAQMAAACJAM9+AAAABlBMVEUUUnz8/vzc8IJ9AAAACXBIWXMAAA7EAAAOxAGVKw4bAAAAsklEQVQ4y9XUvRGDMAwF4JejcOkRGIWVsgEZLaMwgksXHEmEziksvcMHbnCl+xr/SQ8fdyV09BR8B2bPMxA9X4DB8zfw8BywG/x8E5+sr+Kj9SwerSfxYH0RH3T7/3pCjrkftPbXXrS7FnPtmxZTq69ajFc9axG7efWeST3c3stVg7p5h85u/uukm/45cNOfxet+PvIyL2y+WueRzS+bd5YPLE9o/rC8YvnG8pDmZ498/gJNfVfIM2TGXQAAAABJRU5ErkJggg==";
export const NEW_LOGO =
  "iVBORw0KGgoAAAANSUhEUgAAALQAAABAAQMAAACJAM9+AAAABlBMVEWUPhT8/vxgENMFAAAACXBIWXMAAA7EAAAOxAGVKw4bAAAAsklEQVQ4y9XUvRGDMAwF4JejcOkRGIWVsgEZLaMwgksXHEmEziksvcMHbnCl+xr/SQ8fdyV09BR8B2bPMxA9X4DB8zfw8BywG/x8E5+sr+Kj9SwerSfxYH0RH3T7/3pCjrkftPbXXrS7FnPtmxZTq69ajFc9axG7efWeST3c3stVg7p5h85u/uukm/45cNOfxet+PvIyL2y+WueRzS+bd5YPLE9o/rC8YvnG8pDmZ498/gJNfVfIM2TGXQAAAABJRU5ErkJggg==";

const ROOT = "/api/apollo/v1/reservations/voucher-settings";

export const voucherSettingsMembership = {
  id: "52345678-1234-4123-8123-123456789abc",
  profile: "administrator" as const,
  label: "Administración General",
  package_version: 1 as const,
  revision: 1,
  additional_package: null,
  capabilities: ["reservations.view", "configuration.manage", "reservations.voucher_settings"],
  scope: { operator_id: "operador-demo", branch_id: null, assigned_user_id: null },
};

export const reservationsOnlyMembership = {
  ...voucherSettingsMembership,
  id: "62345678-1234-4123-8123-123456789abc",
  profile: "reservations" as const,
  label: "Reservaciones",
  capabilities: ["reservations.view"],
};

type Answer = { status: number; json: unknown };
const failure = (status: number, code: string, field?: string): Answer => ({
  status,
  json: { error: { code, message: "Mensaje del servidor.", ...(field ? { field } : {}) } },
});

/** The session, the identity and the settings of one operator, kept in memory. */
export function createVoucherSettingsServer(
  membership: typeof voucherSettingsMembership | typeof reservationsOnlyMembership,
) {
  let current: ReservationVoucherSettings = {
    revision: 0,
    saved_at: null,
    company: voucherDetails.company,
    instructions: {
      transfer: ["Llame al {phone} si no encuentra a su chofer."],
      excursion: ["Preséntese 10 minutos antes."],
    },
    logo: null,
  };
  const history: ReservationVoucherSettingsChange[] = [];
  const failures: Answer[] = [];
  const saves: ReservationVoucherSettingsInput[] = [];
  const requests: string[] = [];
  const operations: string[] = [];

  function save(input: ReservationVoucherSettingsInput, actor = "Usuario Sintético") {
    const snapshot = (value: ReservationVoucherSettings) => ({
      revision: value.revision,
      company: value.company,
      instructions: value.instructions,
      logo_fingerprint: value.logo && (value.logo === SAVED_LOGO ? "a" : "b").repeat(64),
    });
    const before = current;
    current = {
      revision: current.revision + 1,
      saved_at: "2026-12-24T15:30:00Z",
      company: input.company,
      instructions: input.instructions,
      logo:
        input.logo.action === "replace"
          ? input.logo.content
          : input.logo.action === "remove"
            ? null
            : current.logo,
    };
    history.unshift({
      operation_id: input.operation_id,
      actor_user_id: 7,
      actor_name: actor,
      before: before.revision ? snapshot(before) : null,
      after: snapshot(current),
      occurred_at: "2026-12-24T15:30:00Z",
    });
  }

  return {
    saves,
    requests,
    operations,
    failNext: (status: number, code: string, field?: string) =>
      failures.push(failure(status, code, field)),
    /** Another administrator saves in the meantime. */
    saveElsewhere(change: Partial<Pick<ReservationVoucherSettingsInput, "company" | "logo">>) {
      save(
        {
          operation_id: crypto.randomUUID(),
          expected_revision: current.revision,
          company: current.company,
          instructions: current.instructions,
          logo: { action: "keep" },
          ...change,
        },
        "Otra Persona",
      );
    },
    respond(method: string, path: string, body: unknown): Answer {
      const data = (value: unknown): Answer => ({ status: 200, json: { data: value } });
      if (path === "/api/apollo/v1/session")
        return data({ authenticated: true, csrf_token: "csrf-sintetico" });
      if (path === "/api/apollo/v1/identity")
        return data({ user_id: 7, operator_id: "operador-demo", memberships: [membership] });
      if (path === "/api/apollo/v1/identity/context") return data(membership);
      if (!path.startsWith(ROOT)) return failure(404, "not_found");
      requests.push(`${method} ${path}`);
      const input = body as ReservationVoucherSettingsInput;
      if (method === "POST") operations.push(input.operation_id);
      const failed = failures.shift();
      if (failed) return failed;
      if (path === `${ROOT}/history`)
        return { status: 200, json: { data: history, page: 1, has_more: false } };
      if (method === "GET") return data(current);
      saves.push(input);
      if (input.expected_revision !== current.revision) return failure(409, "conflict");
      save(input);
      return data(current);
    },
  };
}
