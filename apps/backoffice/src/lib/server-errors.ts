import type { FieldValues, Path, UseFormSetError } from "react-hook-form";
import { IdentityApiError } from "../api/identity-api";

export type ServerFieldErrors = Record<string, string>;

export class ApiRequestError extends Error {
  public readonly uncertain: boolean;

  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    options?: {
      fieldErrors?: ServerFieldErrors;
      currentRevision?: number;
      existingId?: string;
      existingPartnerId?: number;
      retryAfterMs?: number;
      uncertain?: boolean;
    },
  ) {
    super(message);
    this.name = "ApiRequestError";
    this.fieldErrors = options?.fieldErrors;
    this.currentRevision = options?.currentRevision;
    this.existingId = options?.existingId;
    this.existingPartnerId = options?.existingPartnerId;
    this.retryAfterMs = options?.retryAfterMs;
    this.uncertain = options?.uncertain ?? status >= 500;
  }

  public readonly fieldErrors?: ServerFieldErrors;
  public readonly currentRevision?: number;
  public readonly existingId?: string;
  public readonly existingPartnerId?: number;
  public readonly retryAfterMs?: number;
}

function firstErrorMessage(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (Array.isArray(value)) {
    const first = value.find((item) => typeof item === "string" && item.trim());
    return typeof first === "string" ? first.trim() : null;
  }
  return null;
}

/**
 * Extracts normalized field errors from Laravel-style (`{ errors: { field: [...] } }`)
 * or Apollo envelope (`{ error: { fields: { field: ... } } }`) validation responses.
 */
export function extractServerFieldErrors(payload: unknown): ServerFieldErrors {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return {};
  }
  const record = payload as Record<string, unknown>;
  const rawFields =
    typeof record.errors === "object" && record.errors !== null && !Array.isArray(record.errors)
      ? (record.errors as Record<string, unknown>)
      : typeof record.error === "object" &&
          record.error !== null &&
          !Array.isArray(record.error) &&
          typeof (record.error as Record<string, unknown>).fields === "object" &&
          (record.error as Record<string, unknown>).fields !== null &&
          !Array.isArray((record.error as Record<string, unknown>).fields)
        ? ((record.error as Record<string, unknown>).fields as Record<string, unknown>)
        : null;

  if (!rawFields) return {};

  const result: ServerFieldErrors = {};
  for (const [field, value] of Object.entries(rawFields)) {
    const message = firstErrorMessage(value);
    if (message) {
      result[field] = message;
    }
  }
  return result;
}

/**
 * Maps server validation errors onto React Hook Form fields and returns any
 * unmapped messages so the form can display them in a top-level alert.
 */
export function applyServerValidationErrors<TFieldValues extends FieldValues>(
  setError: UseFormSetError<TFieldValues>,
  fieldErrors: ServerFieldErrors,
  allowedFields?: ReadonlySet<Path<TFieldValues>>,
  fieldAliases?: Readonly<Record<string, Path<TFieldValues>>>,
): string[] {
  const unmapped: string[] = [];
  for (const [field, message] of Object.entries(fieldErrors)) {
    const mappedField = fieldAliases?.[field] ?? (field as Path<TFieldValues>);
    if (!allowedFields || allowedFields.has(mappedField)) {
      setError(mappedField, { type: "server", message });
    } else {
      unmapped.push(message);
    }
  }
  return unmapped;
}

export function isRevisionConflictError(error: unknown): error is ApiRequestError {
  return (
    error instanceof ApiRequestError &&
    error.status === 409 &&
    (error.code === "conflict" || error.code === "revision_conflict")
  );
}

export function isCatalogDuplicateError(
  error: unknown,
): error is ApiRequestError & { existingId: string } {
  return (
    error instanceof ApiRequestError &&
    error.status === 409 &&
    error.code === "catalog_duplicate" &&
    typeof error.existingId === "string" &&
    error.existingId.length > 0
  );
}

export function isRateOverlapError(
  error: unknown,
): error is ApiRequestError & { existingId: string } {
  return (
    error instanceof ApiRequestError &&
    error.status === 409 &&
    error.code === "rate_overlap" &&
    typeof error.existingId === "string" &&
    error.existingId.length > 0
  );
}

export type ReservationRateConflictCode =
  | "rate_changed"
  | "rate_available"
  | "rate_selection_required"
  | "service_in_progress";

export function isReservationRateConflictError(
  error: unknown,
): error is ApiRequestError & { code: ReservationRateConflictCode } {
  return (
    error instanceof ApiRequestError &&
    error.status === 409 &&
    (error.code === "rate_changed" ||
      error.code === "rate_available" ||
      error.code === "rate_selection_required" ||
      error.code === "service_in_progress")
  );
}

const RESERVATION_LIFECYCLE_CODES = [
  "reschedule_required",
  "service_date_past",
  "reservation_cancelled",
  "invalid_status_change",
] as const;

export type ReservationLifecycleConflictCode = (typeof RESERVATION_LIFECYCLE_CODES)[number];

export function isReservationLifecycleConflictError(
  error: unknown,
): error is ApiRequestError & { code: ReservationLifecycleConflictCode } {
  return (
    error instanceof ApiRequestError &&
    error.status === 409 &&
    (RESERVATION_LIFECYCLE_CODES as readonly string[]).includes(error.code)
  );
}

export function isOperationInvalidTransitionError(error: unknown): error is ApiRequestError {
  return (
    error instanceof ApiRequestError && error.status === 409 && error.code === "invalid_transition"
  );
}

export function isPartyDuplicateError(
  error: unknown,
): error is ApiRequestError & { existingPartnerId: number } {
  return (
    error instanceof ApiRequestError &&
    error.status === 409 &&
    error.code === "party_duplicate" &&
    typeof error.existingPartnerId === "number" &&
    Number.isInteger(error.existingPartnerId) &&
    error.existingPartnerId > 0
  );
}

export function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Math.min(Math.max(seconds * 1000, 0), 300_000);
  }
  const timestamp = Date.parse(trimmed);
  if (!Number.isNaN(timestamp)) {
    return Math.min(Math.max(timestamp - Date.now(), 0), 300_000);
  }
  return undefined;
}

export function parseApiFailure(
  status: number,
  body: unknown,
  fallbackMessage: string,
  extra?: { retryAfterMs?: number },
): ApiRequestError {
  const fieldErrors = extractServerFieldErrors(body);
  const record =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  const nestedError =
    record &&
    typeof record.error === "object" &&
    record.error !== null &&
    !Array.isArray(record.error)
      ? (record.error as Record<string, unknown>)
      : null;

  const rawCode = nestedError?.code;
  const code =
    typeof rawCode === "string" && rawCode.trim()
      ? rawCode.trim()
      : status === 422
        ? "validation_failed"
        : "unknown_error";
  const rawMessage = nestedError?.message ?? record?.message;
  const message =
    typeof rawMessage === "string" && rawMessage.trim() ? rawMessage.trim() : fallbackMessage;
  const existingId =
    typeof nestedError?.existing_id === "string" && nestedError.existing_id.trim()
      ? nestedError.existing_id.trim()
      : undefined;
  const existingPartnerId =
    typeof nestedError?.existing_partner_id === "number" &&
    Number.isInteger(nestedError.existing_partner_id) &&
    nestedError.existing_partner_id > 0
      ? nestedError.existing_partner_id
      : undefined;
  const currentRevision =
    typeof nestedError?.current_revision === "number" ? nestedError.current_revision : undefined;

  if (status === 422 && typeof nestedError?.field === "string" && nestedError.field.trim()) {
    fieldErrors[nestedError.field] = message;
  }

  return new ApiRequestError(status, code, message, {
    fieldErrors: Object.keys(fieldErrors).length > 0 ? fieldErrors : undefined,
    existingId,
    existingPartnerId,
    currentRevision,
    retryAfterMs: extra?.retryAfterMs,
    uncertain: status >= 500,
  });
}

export function isAuthInvalidationError(
  error: unknown,
): { reason: "unauthorized" | "membership_lost" } | null {
  if (typeof error !== "object" || error === null) return null;
  const status = "status" in error && typeof error.status === "number" ? error.status : undefined;
  const code = "code" in error && typeof error.code === "string" ? error.code : undefined;

  if (status === 401 || code === "unauthenticated") {
    return { reason: "unauthorized" };
  }
  const isIdentityError =
    error instanceof IdentityApiError ||
    (error instanceof Error && error.name === "IdentityApiError");
  if (
    code === "invalid_membership" ||
    code === "membership_conflict" ||
    (isIdentityError && (status === 403 || status === 409))
  ) {
    return { reason: "membership_lost" };
  }
  return null;
}
