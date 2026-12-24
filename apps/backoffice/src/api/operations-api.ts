import { es } from "../i18n/es";
import { ApiRequestError } from "../lib/server-errors";
import type { Membership } from "./identity-response";
import { requireMembershipHeader, requireWriteHeaders, runPlatformCall } from "./platform-call";
import { createPlatformClient } from "./platform-client";
import type { components } from "./platform-v1.generated";

export type OperationAnyService = components["schemas"]["OperationService"];
export type OperationService = components["schemas"]["OperationTransferService"];
export type OperationServicePage = Omit<components["schemas"]["OperationServicePage"], "data"> & {
  readonly data: readonly OperationService[];
};
export type OperationStop = components["schemas"]["OperationStop"];
export type OperationAssignmentOwn = components["schemas"]["OperationAssignmentOwn"];
export type OperationAssignmentSupplier = components["schemas"]["OperationAssignmentSupplier"];
export type OperationAssignment = OperationAssignmentOwn | OperationAssignmentSupplier | null;
export type OperationEventAssignment = components["schemas"]["OperationEventAssignment"];
export type OperationAssignInput = components["schemas"]["OperationAssignInput"];
export type OperationTransitionInput = components["schemas"]["OperationTransitionInput"];
export type OperationRouteReviewInput = components["schemas"]["OperationRouteReviewInput"];
export type OperationSupplier = components["schemas"]["OperationSupplier"];
export type OperationSupplierList = components["schemas"]["OperationSupplierList"];
export type OperationEventMissionState = components["schemas"]["OperationEventMissionState"];

const TRANSFER_CHANGED_FIELDS = [
  "origin",
  "destination",
  "scheduled_at",
  "mode",
  "passengers",
  "flight",
  "lead_name",
] as const;
export type OperationChangedField = (typeof TRANSFER_CHANGED_FIELDS)[number];
const TRANSFER_CHANGED_FIELD_SET: ReadonlySet<string> = new Set(TRANSFER_CHANGED_FIELDS);

export type OperationMissionEvent = Omit<
  components["schemas"]["OperationMissionEvent"],
  "changed_fields"
> & {
  readonly changed_fields: readonly OperationChangedField[];
};
export type OperationEventPage = Omit<components["schemas"]["OperationEventPage"], "data"> & {
  readonly data: readonly OperationMissionEvent[];
};

export type OperationAttentionFlag = OperationService["attention"][number];
export type OperationPlanningStatus = OperationService["planning_status"];
export type OperationExecutionStatus = OperationService["execution_status"];

const EXCURSION_UNSUPPORTED_MESSAGE =
  "Este servicio operativo corresponde a una excursión; su pantalla estará disponible en la próxima versión.";

function isTransferOperationService(service: OperationAnyService): service is OperationService {
  return service.type === "transfer";
}

function assertTransferOperationService(service: OperationAnyService): OperationService {
  if (!isTransferOperationService(service)) {
    throw new ApiRequestError(422, "unsupported_service_type", EXCURSION_UNSUPPORTED_MESSAGE, {
      uncertain: false,
    });
  }
  return service;
}

function isTransferChangedField(field: string): field is OperationChangedField {
  return TRANSFER_CHANGED_FIELD_SET.has(field);
}

export type ListOperationServicesFilter = {
  date: string;
  planning_status?: OperationPlanningStatus;
  execution_status?: OperationExecutionStatus;
  mode?: "private" | "shared";
  /** Lists only the services withdrawn from that date. */
  closed?: boolean;
  page?: number;
};

export function createOperationsApi(
  origin = typeof window !== "undefined" ? window.location.origin : "http://localhost",
  transport: typeof fetch = fetch,
) {
  const client = createPlatformClient(origin, transport);

  return {
    async listServices(
      actor: Membership,
      filters: ListOperationServicesFilter,
      signal?: AbortSignal,
    ): Promise<OperationServicePage> {
      const result = await runPlatformCall<components["schemas"]["OperationServicePage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/operations/services", {
            params: {
              header: requireMembershipHeader(actor),
              query: {
                date: filters.date,
                type: "transfer",
                ...(filters.planning_status ? { planning_status: filters.planning_status } : {}),
                ...(filters.execution_status ? { execution_status: filters.execution_status } : {}),
                ...(filters.mode ? { mode: filters.mode } : {}),
                ...(filters.closed ? { closed: "true" as const } : {}),
                ...(filters.page && filters.page > 1 ? { page: filters.page } : {}),
              },
            },
            signal: bounded,
          }),
        es.operations.errors.loadListFailed,
        signal,
      );
      const transfers: OperationService[] = [];
      for (const item of result.data) {
        transfers.push(assertTransferOperationService(item));
      }
      return {
        ...result,
        data: transfers,
      };
    },

    async getService(
      actor: Membership,
      id: string,
      signal?: AbortSignal,
    ): Promise<OperationService> {
      const result = await runPlatformCall<{ readonly data: OperationAnyService }>(
        (bounded) =>
          client.GET("/api/apollo/v1/operations/services/{id}", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
            },
            signal: bounded,
          }),
        es.operations.errors.loadDetailFailed,
        signal,
      );
      return assertTransferOperationService(result.data);
    },

    async getServiceEvents(
      actor: Membership,
      id: string,
      page = 1,
      signal?: AbortSignal,
    ): Promise<OperationEventPage> {
      const result = await runPlatformCall<components["schemas"]["OperationEventPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/operations/services/{id}/events", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
              query: page > 1 ? { page } : {},
            },
            signal: bounded,
          }),
        es.operations.detail.history.errorTitle,
        signal,
      );
      return {
        ...result,
        data: result.data.map((event) => ({
          ...event,
          changed_fields: event.changed_fields.filter(isTransferChangedField),
        })),
      };
    },

    async listSuppliers(
      actor: Membership,
      signal?: AbortSignal,
    ): Promise<readonly OperationSupplier[]> {
      const result = await runPlatformCall<OperationSupplierList>(
        (bounded) =>
          client.GET("/api/apollo/v1/operations/suppliers", {
            params: { header: requireMembershipHeader(actor) },
            signal: bounded,
          }),
        es.operations.errors.loadSuppliersFailed,
        signal,
      );
      return result.data;
    },

    async assignMission(
      actor: Membership,
      csrf: string,
      missionId: string,
      input: OperationAssignInput,
      signal?: AbortSignal,
    ): Promise<OperationService> {
      const result = await runPlatformCall<{ readonly data: OperationAnyService }>(
        (bounded) =>
          client.POST("/api/apollo/v1/operations/missions/{id}/assignment", {
            params: {
              header: requireWriteHeaders(actor, csrf),
              path: { id: missionId },
            },
            body: input,
            signal: bounded,
          }),
        es.operations.errors.saveFailed,
        signal,
      );
      return assertTransferOperationService(result.data);
    },

    async transitionMission(
      actor: Membership,
      csrf: string,
      missionId: string,
      input: OperationTransitionInput,
      signal?: AbortSignal,
    ): Promise<OperationService> {
      const result = await runPlatformCall<{ readonly data: OperationAnyService }>(
        (bounded) =>
          client.POST("/api/apollo/v1/operations/missions/{id}/transitions", {
            params: {
              header: requireWriteHeaders(actor, csrf),
              path: { id: missionId },
            },
            body: input,
            signal: bounded,
          }),
        es.operations.errors.saveFailed,
        signal,
      );
      return assertTransferOperationService(result.data);
    },

    async reviewRoute(
      actor: Membership,
      csrf: string,
      missionId: string,
      input: OperationRouteReviewInput,
      signal?: AbortSignal,
    ): Promise<OperationService> {
      const result = await runPlatformCall<{ readonly data: OperationAnyService }>(
        (bounded) =>
          client.POST("/api/apollo/v1/operations/missions/{id}/route-review", {
            params: {
              header: requireWriteHeaders(actor, csrf),
              path: { id: missionId },
            },
            body: input,
            signal: bounded,
          }),
        es.operations.errors.saveFailed,
        signal,
      );
      return assertTransferOperationService(result.data);
    },
  };
}

export type OperationsApi = ReturnType<typeof createOperationsApi>;
