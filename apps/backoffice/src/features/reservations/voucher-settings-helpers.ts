import type {
  ReservationVoucher,
  ReservationVoucherSettings,
  ReservationVoucherSettingsChange,
  ReservationVoucherSettingsInput,
} from "../../api/reservations-api";
import type { ConflictFieldComparison } from "../../components/RevisionConflictBanner";
import { es } from "../../i18n/es";

const copy = es.reservations.voucherSettings;
const history = es.catalog.history;

export type VoucherCompany = ReservationVoucherSettings["company"];
export type VoucherType = keyof ReservationVoucherSettings["instructions"];
export type VoucherSettingsRecord = ReservationVoucherSettings & { id: string };
type CompanyField = keyof VoucherCompany;

/** Instructions are edited as text, one per line. The logo is the Base64 image that will print. */
export type VoucherSettingsFormValues = {
  company: VoucherCompany;
  instructions: Record<VoucherType, string>;
  logo: string | null;
};
export type VoucherSettingsPath =
  | `company.${CompanyField}`
  | `instructions.${VoucherType}`
  | "logo";

export const COMPANY_FIELDS: readonly {
  name: CompanyField;
  maxLength: number;
  required: boolean;
  type?: "tel" | "email";
}[] = [
  { name: "trade_name", maxLength: 80, required: true },
  { name: "legal_name", maxLength: 120, required: true },
  { name: "tax_id", maxLength: 40, required: true },
  { name: "phone", maxLength: 40, required: true, type: "tel" },
  { name: "email", maxLength: 160, required: false, type: "email" },
  { name: "website", maxLength: 120, required: false },
  { name: "address", maxLength: 200, required: false },
];
export const VOUCHER_TYPES = ["transfer", "excursion"] as const;
export const VOUCHER_SETTINGS_PATHS: ReadonlySet<VoucherSettingsPath> = new Set([
  ...COMPANY_FIELDS.map(({ name }) => `company.${name}` as const),
  ...VOUCHER_TYPES.map((type) => `instructions.${type}` as const),
  "logo" as const,
]);
const MAX_LINES = 12;
const MAX_LINE_LENGTH = 300;
export const MAX_LOGO_BYTES = 5_000_000;

export function voucherSettingsToFormValues(
  settings: ReservationVoucherSettings,
): VoucherSettingsFormValues {
  return {
    company: { ...settings.company },
    instructions: {
      transfer: settings.instructions.transfer.join("\n"),
      excursion: settings.instructions.excursion.join("\n"),
    },
    logo: settings.logo,
  };
}

const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

export function instructionLines(text: string): string[] {
  return text.split(/\r?\n/).map(oneLine).filter(Boolean);
}

/** Checks what the server also checks, to name the field and the line before sending. */
export function prepareVoucherSettings(
  values: VoucherSettingsFormValues,
  savedLogo: string | null,
): {
  body: Pick<ReservationVoucherSettingsInput, "company" | "instructions" | "logo">;
  fieldErrors: Partial<Record<VoucherSettingsPath, string>>;
} {
  const fieldErrors: Partial<Record<VoucherSettingsPath, string>> = {};
  const company = { ...values.company };
  for (const { name, maxLength, required } of COMPANY_FIELDS) {
    company[name] = oneLine(values.company[name]);
    if (required && !company[name]) fieldErrors[`company.${name}`] = copy.errors.required;
    else if (company[name].length > maxLength)
      fieldErrors[`company.${name}`] = copy.errors.tooLong(maxLength);
  }
  if (company.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(company.email))
    fieldErrors["company.email"] ??= copy.errors.email;

  const instructions = { transfer: [] as string[], excursion: [] as string[] };
  for (const type of VOUCHER_TYPES) {
    const lines = instructionLines(values.instructions[type]);
    instructions[type] = lines;
    const tooLong = lines.findIndex((line) => line.length > MAX_LINE_LENGTH);
    const marker = lines.findIndex((line) => /[{}]/.test(line.replaceAll("{phone}", "")));
    const error =
      lines.length === 0
        ? copy.errors.noLines
        : lines.length > MAX_LINES
          ? copy.errors.tooManyLines(lines.length, MAX_LINES)
          : tooLong >= 0
            ? copy.errors.longLine(tooLong + 1, MAX_LINE_LENGTH)
            : marker >= 0
              ? copy.errors.marker(marker + 1)
              : null;
    if (error) fieldErrors[`instructions.${type}`] = error;
  }

  const logo: ReservationVoucherSettingsInput["logo"] =
    values.logo === savedLogo
      ? { action: "keep" }
      : values.logo === null
        ? { action: "remove" }
        : { action: "replace", content: values.logo };
  return { body: { company, instructions, logo }, fieldErrors };
}

const isJpeg = (content: string) => content.startsWith("/9j/");
const isPng = (content: string) => content.startsWith("iVBORw0KGgo");

/** The Base64 content of a PNG or JPEG, or null. The server decides by decoding it. */
export async function readLogoFile(file: File): Promise<string | null> {
  if (file.size > MAX_LOGO_BYTES) return null;
  const address = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  const content = address.slice(address.indexOf(",") + 1);
  return isPng(content) || isJpeg(content) ? content : null;
}

export const logoSource = (content: string) =>
  `data:image/${isJpeg(content) ? "jpeg" : "png"};base64,${content}`;

export function buildVoucherSettingsComparison(
  server: ReservationVoucherSettings,
  draft: VoucherSettingsFormValues,
): readonly ConflictFieldComparison[] {
  const saved = voucherSettingsToFormValues(server);
  const text = (value: string) => value || history.valueEmpty;
  const rows: ConflictFieldComparison[] = [
    ...COMPANY_FIELDS.map(({ name }) => ({
      label: copy.fields[name],
      serverValue: text(saved.company[name]),
      draftValue: text(oneLine(draft.company[name])),
    })),
    ...VOUCHER_TYPES.map((type) => ({
      label: copy.instructions[type],
      serverValue: text(server.instructions[type].join(" / ")),
      draftValue: text(instructionLines(draft.instructions[type]).join(" / ")),
    })),
  ].filter((row) => row.serverValue !== row.draftValue);
  if (saved.logo !== draft.logo) {
    rows.push({
      label: copy.logo.legend,
      serverValue: saved.logo ? copy.logo.saved : copy.logo.none,
      draftValue: draft.logo ? copy.logo.different : copy.logo.none,
    });
  }
  return rows;
}

export function formatVoucherSettingsChange(
  entry: ReservationVoucherSettingsChange,
): readonly string[] {
  const { before, after } = entry;
  const lines = [copy.revision(after.revision)];
  const add = (label: string, from: string | undefined, to: string) => {
    if (from === to) return;
    lines.push(
      from === undefined
        ? history.fieldInitial(label, to || history.valueEmpty)
        : history.fieldChange(label, from || history.valueEmpty, to || history.valueEmpty),
    );
  };
  for (const { name } of COMPANY_FIELDS)
    add(copy.fields[name], before?.company[name], after.company[name]);
  for (const type of VOUCHER_TYPES)
    add(
      copy.instructions[type],
      before?.instructions[type].join(" / "),
      after.instructions[type].join(" / "),
    );
  const [from, to] = [before?.logo_fingerprint ?? null, after.logo_fingerprint];
  if (!before)
    lines.push(history.fieldInitial(copy.logo.legend, to ? copy.logo.saved : copy.logo.none));
  else if (from !== to)
    lines.push(
      !to ? copy.logo.removedEntry : from ? copy.logo.replacedEntry : copy.logo.addedEntry,
    );
  if (lines.length === 1) lines.push(history.noFieldDiff);
  return lines;
}

/** Synthetic reservation printed with the values of the form. */
export function sampleVoucher(
  type: VoucherType,
  { company, instructions }: VoucherSettingsFormValues,
): ReservationVoucher {
  const common = {
    code: copy.sample.code,
    status: "active" as const,
    revision: 1,
    created_by_name: copy.sample.seller,
    created_at: "2027-01-10T10:15:00-04:00",
    holder_name: copy.sample.holder,
    holder_phone: "809-555-0101",
    holder_email: "pasajero@example.invalid",
    language: "es",
    members: [copy.sample.companion],
    adults: 2,
    children: 0,
    infants: 0,
    public_notes: null,
    agency_name: null,
    agency_reference: null,
    company,
    instructions: instructionLines(instructions[type]).map((line) =>
      line.replaceAll("{phone}", company.phone),
    ),
  };
  if (type === "transfer") {
    return {
      ...common,
      type,
      routes: [
        {
          kind: "arrival",
          mode: "private",
          origin_name: copy.sample.airport,
          origin_zone_name: copy.sample.zone,
          destination_name: copy.sample.hotel,
          destination_zone_name: copy.sample.zone,
          scheduled_at: "2027-01-15T14:30:00-04:00",
          flight: "XX 100",
          flight_departure_at: null,
          lead_name: null,
          passengers: null,
        },
      ],
    };
  }
  return {
    ...common,
    type,
    excursion: {
      excursion_name: copy.sample.excursion,
      service_date: "2027-01-15",
      shift_name: copy.sample.shift,
      shift_time: "08:00",
      pickup: {
        time: "07:30",
        location: copy.sample.hotel,
        zone_name: copy.sample.zone,
        instructions: null,
        pending: false,
      },
      seller: { representative_name: copy.sample.seller, ticket_number: null },
    },
  };
}
