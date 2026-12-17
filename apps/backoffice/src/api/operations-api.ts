import { es } from "../i18n/es";
import type { Membership } from "./identity-response";
import { requireMembershipHeader, requireWriteHeaders, runPlatformCall } from "./platform-call";
import { createPlatformClient } from "./platform-client";
import type { components } from "./platform-v1.generated";

export type OperationService = components["schemas"]["OperationService"];
export type OperationServicePage = components["schemas"]["OperationServicePage"];
export type OperationStop = components["schemas"]["OperationStop"];
export type OperationAssignmentOwn = components["schemas"]["OperationAssignmentOwn"];
export type OperationAssignmentSupplier = components["schemas"]["OperationAssignmentSupplier"];
export type OperationAssignment = OperationAssignmentOwn | OperationAssignmentSupplier | null;
export type OperationEventAssignment =
  | OperationAssignmentOwn
  | {
      readonly kind: "supplier";
      readonly supplier_id: string;
      readonly supplier_name?: string | null;
      readonly driver_name: string | null;
      readonly vehicle_label: string | null;
    }
  | null;
export type OperationAssignInput = components["schemas"]["OperationAssignInput"];
export type OperationTransitionInput = components["schemas"]["OperationTransitionInput"];
export type OperationRouteReviewInput = components["schemas"]["OperationRouteReviewInput"];
export type OperationSupplier = components["schemas"]["OperationSupplier"];
export type OperationSupplierList = components["schemas"]["OperationSupplierList"];
export type OperationEventMissionState = Omit<
  components["schemas"]["OperationEventMissionState"],
  "assignment"
> & {
  readonly assignment: OperationEventAssignment;
};
export type OperationMissionEvent = Omit<
  components["schemas"]["OperationMissionEvent"],
  "before" | "after"
> & {
  readonly before: OperationEventMissionState | null;
  readonly after: OperationEventMissionState;
};
export type OperationChangedField = OperationMissionEvent["changed_fields"][number];
export type OperationEventPage = Omit<components["schemas"]["OperationEventPage"], "data"> & {
  readonly data: readonly OperationMissionEvent[];
};

export type OperationAttentionFlag = OperationService["attention"][number];
export type OperationPlanningStatus = OperationService["planning_status"];
export type OperationExecutionStatus = OperationService["execution_status"];

export type ListOperationServicesFilter = {
  date: string;
  planning_status?: OperationPlanningStatus;
  execution_status?: OperationExecutionStatus;
  mode?: "private" | "shared";
  page?: number;
};

export function createOperationsApi(
  origin = typeof window !== "undefined" ? window.location.origin : "http://localhost",
  transport: typeof fetch = fetch,
) {
  const client = createPlatformClient(origin, transport);

  return {
    listServices(actor: Membership, filters: ListOperationServicesFilter, signal?: AbortSignal) {
      return runPlatformCall<OperationServicePage>(
        (bounded) =>
          client.GET("/api/apollo/v1/operations/services", {
            params: {
              header: requireMembershipHeader(actor),
              query: {
                date: filters.date,
                ...(filters.planning_status ? { planning_status: filters.planning_status } : {}),
                ...(filters.execution_status ? { execution_status: filters.execution_status } : {}),
                ...(filters.mode ? { mode: filters.mode } : {}),
                ...(filters.page && filters.page > 1 ? { page: filters.page } : {}),
              },
            },
            signal: bounded,
          }),
        es.operations.errors.loadListFailed,
        signal,
      );
    },

    async getService(
      actor: Membership,
      id: string,
      signal?: AbortSignal,
    ): Promise<OperationService> {
      const result = await runPlatformCall<{ readonly data: OperationService }>(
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
      return result.data;
    },

    getServiceEvents(actor: Membership, id: string, page = 1, signal?: AbortSignal) {
      return runPlatformCall<OperationEventPage>(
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
      const result = await runPlatformCall<{ readonly data: OperationService }>(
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
      return result.data;
    },

    async transitionMission(
      actor: Membership,
      csrf: string,
      missionId: string,
      input: OperationTransitionInput,
      signal?: AbortSignal,
    ): Promise<OperationService> {
      const result = await runPlatformCall<{ readonly data: OperationService }>(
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
      return result.data;
    },

    async reviewRoute(
      actor: Membership,
      csrf: string,
      missionId: string,
      input: OperationRouteReviewInput,
      signal?: AbortSignal,
    ): Promise<OperationService> {
      const result = await runPlatformCall<{ readonly data: OperationService }>(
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
      return result.data;
    },
  };
}

export type OperationsApi = ReturnType<typeof createOperationsApi>;
