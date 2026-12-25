import { es } from "../i18n/es";
import type { Membership } from "./identity-response";
import { requireMembershipHeader, requireWriteHeaders, runPlatformCall } from "./platform-call";
import { createPlatformClient } from "./platform-client";
import type { components } from "./platform-v1.generated";

export type Reservation = components["schemas"]["Reservation"];
export type ExcursionReservation = components["schemas"]["ExcursionReservation"];
export type ReservationExcursionRateChoiceRevision =
  components["schemas"]["ReservationExcursionRateChoiceRevision"];
export type ReservationFrozenExcursionRate =
  components["schemas"]["ReservationFrozenExcursionRate"];
export type ReservationExcursionRevisionInput =
  components["schemas"]["ReservationExcursionRevisionInput"];
export type TransferReservation = components["schemas"]["TransferReservation"];
export type TransferReservationCreate = components["schemas"]["TransferReservationCreate"];
export type TransferReservationRevision = components["schemas"]["TransferReservationRevision"];
export type ReservationSnapshot = components["schemas"]["ReservationSnapshot"];
export type ReservationRoute = components["schemas"]["ReservationRoute"];
export type ReservationRouteSnapshot = components["schemas"]["ReservationRouteSnapshot"];
export type ReservationFrozenRate = components["schemas"]["ReservationFrozenRate"];
export type ReservationCreate = components["schemas"]["ReservationCreate"];
export type ReservationRevision = components["schemas"]["ReservationRevision"];
export type TransferRouteKind = components["schemas"]["TransferRouteKind"];
export type ReservationRouteInput = components["schemas"]["ReservationRouteInput"];
export type ReservationRouteRevisionInput = components["schemas"]["ReservationRouteRevisionInput"];
export type ReservationRateChoiceCreate = components["schemas"]["ReservationRateChoiceCreate"];
export type ReservationRateChoiceRevision = components["schemas"]["ReservationRateChoiceRevision"];
export type ReservationPage = components["schemas"]["ReservationPage"];
export type ReservationChange = components["schemas"]["ReservationChange"];
export type ReservationHistoryPage = components["schemas"]["ReservationHistoryPage"];
export type ReservationRepresentative = components["schemas"]["ReservationRepresentative"];
export type ReservationRepresentativeList = components["schemas"]["ReservationRepresentativeList"];
export type ReservationVoucher = components["schemas"]["ReservationVoucher"];
export type ReservationVoucherIssue = components["schemas"]["ReservationVoucherIssue"];
export type ReservationVoucherIssueInput = components["schemas"]["ReservationVoucherIssueInput"];
export type ReservationVoucherSettings = components["schemas"]["ReservationVoucherSettings"];
export type ReservationVoucherSettingsInput =
  components["schemas"]["ReservationVoucherSettingsInput"];
export type ReservationVoucherSettingsChange =
  components["schemas"]["ReservationVoucherSettingsChange"];
export type ReservationVoucherRoute = components["schemas"]["ReservationVoucherRoute"];

export type ReservationStatus = components["schemas"]["ReservationStatus"];
export type ReservationSuspendInput = components["schemas"]["ReservationSuspendInput"];
export type ReservationCancelInput = components["schemas"]["ReservationCancelInput"];
export type ReservationRestoreInput = components["schemas"]["ReservationRestoreInput"];

export type ReservationSearchCriterion = components["schemas"]["ReservationSearchCriterion"];
export type ReservationCalendarDay = components["schemas"]["ReservationCalendarDay"];
export type ReservationCalendarSummary = components["schemas"]["ReservationCalendarSummary"];
export type ReservationCalendarService = components["schemas"]["ReservationCalendarService"];
export type ReservationCalendarPage = components["schemas"]["ReservationCalendarPage"];
export type ReservationServiceOperationalState =
  components["schemas"]["ReservationServiceOperationalState"];
export type ReservationOperationalStatus = components["schemas"]["ReservationOperationalStatus"];

export type ReservationSource = Reservation["source"];
export type ReservationRateStatus = "authorized" | "pending";

export type ListReservationsFilter = {
  type?: Reservation["type"];
  status?: ReservationStatus;
  date_from?: string;
  date_to?: string;
  search_by?: ReservationSearchCriterion;
  search?: string;
  search_destination?: string;
  agency_id?: string;
  mode?: "private" | "shared";
  rate_status?: ReservationRateStatus;
  page?: number;
};

export function createReservationsApi(
  origin = typeof window !== "undefined" ? window.location.origin : "http://localhost",
  transport: typeof fetch = fetch,
) {
  const client = createPlatformClient(origin, transport);

  return {
    listReservations(
      actor: Membership,
      filters: ListReservationsFilter = {},
      signal?: AbortSignal,
    ) {
      return runPlatformCall<ReservationPage>(
        (bounded) =>
          client.GET("/api/apollo/v1/reservations", {
            params: {
              header: requireMembershipHeader(actor),
              query: {
                ...(filters.type ? { type: filters.type } : {}),
                ...(filters.status ? { status: filters.status } : {}),
                ...(filters.date_from ? { date_from: filters.date_from } : {}),
                ...(filters.date_to ? { date_to: filters.date_to } : {}),
                ...(filters.search_by
                  ? {
                      search_by: filters.search_by,
                      search: filters.search,
                      ...(filters.search_destination
                        ? { search_destination: filters.search_destination }
                        : {}),
                    }
                  : {}),
                ...(filters.agency_id ? { agency_id: filters.agency_id } : {}),
                ...(filters.mode ? { mode: filters.mode } : {}),
                ...(filters.rate_status ? { rate_status: filters.rate_status } : {}),
                ...(filters.page && filters.page > 1 ? { page: filters.page } : {}),
              },
            },
            signal: bounded,
          }),
        es.reservations.errors.loadListFailed,
        signal,
      );
    },

    async getReservationCalendar(
      actor: Membership,
      dateFrom: string,
      dateTo: string,
      signal?: AbortSignal,
    ): Promise<readonly ReservationCalendarDay[]> {
      const result = await runPlatformCall<ReservationCalendarSummary>(
        (bounded) =>
          client.GET("/api/apollo/v1/reservations/calendar", {
            params: {
              header: requireMembershipHeader(actor),
              query: { date_from: dateFrom, date_to: dateTo },
            },
            signal: bounded,
          }),
        es.reservations.errors.loadCalendarFailed,
        signal,
      );
      return result.data;
    },

    listReservationCalendarDay(
      actor: Membership,
      date: string,
      { page, includeCancelled }: { page: number; includeCancelled: boolean },
      signal?: AbortSignal,
    ) {
      return runPlatformCall<ReservationCalendarPage>(
        (bounded) =>
          client.GET("/api/apollo/v1/reservations/calendar/{date}", {
            params: {
              header: requireMembershipHeader(actor),
              path: { date },
              query: {
                ...(includeCancelled ? { include_cancelled: "true" as const } : {}),
                ...(page > 1 ? { page } : {}),
              },
            },
            signal: bounded,
          }),
        es.reservations.errors.loadCalendarDayFailed,
        signal,
      );
    },

    async listRepresentatives(
      actor: Membership,
      signal?: AbortSignal,
    ): Promise<readonly ReservationRepresentative[]> {
      const result = await runPlatformCall<ReservationRepresentativeList>(
        (bounded) =>
          client.GET("/api/apollo/v1/reservations/representatives", {
            params: { header: requireMembershipHeader(actor) },
            signal: bounded,
          }),
        es.reservations.errors.loadRepresentativesFailed,
        signal,
      );
      return result.data;
    },

    async getReservation(
      actor: Membership,
      id: string,
      signal?: AbortSignal,
    ): Promise<Reservation> {
      const result = await runPlatformCall<{ readonly data: Reservation }>(
        (bounded) =>
          client.GET("/api/apollo/v1/reservations/{id}", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
            },
            signal: bounded,
          }),
        es.reservations.errors.loadDetailFailed,
        signal,
      );
      return result.data;
    },

    async getReservationVoucher(
      actor: Membership,
      id: string,
      signal?: AbortSignal,
    ): Promise<ReservationVoucher> {
      const result = await runPlatformCall<{ readonly data: ReservationVoucher }>(
        (bounded) =>
          client.GET("/api/apollo/v1/reservations/{id}/voucher", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
            },
            signal: bounded,
          }),
        es.reservations.errors.loadVoucherFailed,
        signal,
      );
      return result.data;
    },

    async issueReservationVoucher(
      actor: Membership,
      csrf: string,
      id: string,
      input: ReservationVoucherIssueInput,
      signal?: AbortSignal,
    ): Promise<ReservationVoucherIssue> {
      const result = await runPlatformCall<{ readonly data: ReservationVoucherIssue }>(
        (bounded) =>
          client.POST("/api/apollo/v1/reservations/{id}/voucher/issues", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body: input,
            signal: bounded,
          }),
        es.reservations.errors.downloadVoucherFailed,
        signal,
      );
      return result.data;
    },

    async downloadReservationVoucher(
      actor: Membership,
      id: string,
      issue: string,
      signal?: AbortSignal,
    ): Promise<Blob> {
      return runPlatformCall<Blob>(
        (bounded) =>
          client.GET("/api/apollo/v1/reservations/{id}/voucher/issues/{issue}/pdf", {
            params: { header: requireMembershipHeader(actor), path: { id, issue } },
            parseAs: "blob",
            signal: bounded,
          }),
        es.reservations.errors.downloadVoucherFailed,
        signal,
        "application/pdf",
      );
    },

    async getVoucherSettings(
      actor: Membership,
      signal?: AbortSignal,
    ): Promise<ReservationVoucherSettings> {
      const result = await runPlatformCall<{ readonly data: ReservationVoucherSettings }>(
        (bounded) =>
          client.GET("/api/apollo/v1/reservations/voucher-settings", {
            params: { header: requireMembershipHeader(actor) },
            signal: bounded,
          }),
        es.reservations.voucherSettings.loadFailed,
        signal,
      );
      return result.data;
    },

    async saveVoucherSettings(
      actor: Membership,
      csrf: string,
      input: ReservationVoucherSettingsInput,
      signal?: AbortSignal,
    ): Promise<ReservationVoucherSettings> {
      const result = await runPlatformCall<{ readonly data: ReservationVoucherSettings }>(
        (bounded) =>
          client.POST("/api/apollo/v1/reservations/voucher-settings", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body: input,
            signal: bounded,
          }),
        es.reservations.voucherSettings.saveFailed,
        signal,
        "application/json",
        // The logo travels inside, up to 7 MB on a slow connection.
        60000,
      );
      return result.data;
    },

    getVoucherSettingsHistory(actor: Membership, page = 1, signal?: AbortSignal) {
      return runPlatformCall<components["schemas"]["ReservationVoucherSettingsHistoryPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/reservations/voucher-settings/history", {
            params: {
              header: requireMembershipHeader(actor),
              query: page > 1 ? { page } : {},
            },
            signal: bounded,
          }),
        es.catalog.history.errorTitle,
        signal,
      );
    },

    async getReservationOperationalStatus(
      actor: Membership,
      id: string,
      signal?: AbortSignal,
    ): Promise<ReservationOperationalStatus> {
      const result = await runPlatformCall<{ readonly data: ReservationOperationalStatus }>(
        (bounded) =>
          client.GET("/api/apollo/v1/reservations/{id}/operational-status", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
            },
            signal: bounded,
          }),
        es.reservations.errors.loadOperationalStatusFailed,
        signal,
      );
      return result.data;
    },

    getReservationHistory(actor: Membership, id: string, page = 1, signal?: AbortSignal) {
      return runPlatformCall<ReservationHistoryPage>(
        (bounded) =>
          client.GET("/api/apollo/v1/reservations/{id}/history", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
              query: page > 1 ? { page } : {},
            },
            signal: bounded,
          }),
        es.catalog.history.errorTitle,
        signal,
      );
    },

    async createReservation(
      actor: Membership,
      csrf: string,
      input: ReservationCreate,
      signal?: AbortSignal,
    ): Promise<Reservation> {
      const result = await runPlatformCall<{ readonly data: Reservation }>(
        (bounded) =>
          client.POST("/api/apollo/v1/reservations", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body: input,
            signal: bounded,
          }),
        es.reservations.errors.saveFailed,
        signal,
      );
      return result.data;
    },

    async reviseReservation(
      actor: Membership,
      csrf: string,
      id: string,
      input: ReservationRevision,
      signal?: AbortSignal,
    ): Promise<Reservation> {
      const result = await runPlatformCall<{ readonly data: Reservation }>(
        (bounded) =>
          client.PATCH("/api/apollo/v1/reservations/{id}", {
            params: {
              header: requireWriteHeaders(actor, csrf),
              path: { id },
            },
            body: input,
            signal: bounded,
          }),
        es.reservations.errors.saveFailed,
        signal,
      );
      return result.data;
    },

    async reactivateReservation(
      actor: Membership,
      csrf: string,
      id: string,
      input: ReservationRevision,
      signal?: AbortSignal,
    ): Promise<Reservation> {
      const result = await runPlatformCall<{ readonly data: Reservation }>(
        (bounded) =>
          client.POST("/api/apollo/v1/reservations/{id}/reactivate", {
            params: {
              header: requireWriteHeaders(actor, csrf),
              path: { id },
            },
            body: input,
            signal: bounded,
          }),
        es.reservations.errors.saveFailed,
        signal,
      );
      return result.data;
    },

    async suspendReservation(
      actor: Membership,
      csrf: string,
      id: string,
      input: ReservationSuspendInput,
      signal?: AbortSignal,
    ): Promise<Reservation> {
      const result = await runPlatformCall<{ readonly data: Reservation }>(
        (bounded) =>
          client.POST("/api/apollo/v1/reservations/{id}/suspend", {
            params: {
              header: requireWriteHeaders(actor, csrf),
              path: { id },
            },
            body: input,
            signal: bounded,
          }),
        es.reservations.errors.suspendFailed,
        signal,
      );
      return result.data;
    },

    async cancelReservation(
      actor: Membership,
      csrf: string,
      id: string,
      input: ReservationCancelInput,
      signal?: AbortSignal,
    ): Promise<Reservation> {
      const result = await runPlatformCall<{ readonly data: Reservation }>(
        (bounded) =>
          client.POST("/api/apollo/v1/reservations/{id}/cancel", {
            params: {
              header: requireWriteHeaders(actor, csrf),
              path: { id },
            },
            body: input,
            signal: bounded,
          }),
        es.reservations.errors.cancelFailed,
        signal,
      );
      return result.data;
    },

    async restoreReservation(
      actor: Membership,
      csrf: string,
      id: string,
      input: ReservationRestoreInput,
      signal?: AbortSignal,
    ): Promise<Reservation> {
      const result = await runPlatformCall<{ readonly data: Reservation }>(
        (bounded) =>
          client.POST("/api/apollo/v1/reservations/{id}/restore", {
            params: {
              header: requireWriteHeaders(actor, csrf),
              path: { id },
            },
            body: input,
            signal: bounded,
          }),
        es.reservations.errors.restoreFailed,
        signal,
      );
      return result.data;
    },
  };
}

export type ReservationsApi = ReturnType<typeof createReservationsApi>;
