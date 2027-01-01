import { es } from "../i18n/es";
import { ApiRequestError } from "../lib/server-errors";
import type { Membership } from "./identity-response";
import { requireMembershipHeader, requireWriteHeaders, runPlatformCall } from "./platform-call";
import { createPlatformClient } from "./platform-client";
import type { components } from "./platform-v1.generated";

export type OperationService = components["schemas"]["OperationService"];
export type OperationAnyService = OperationService;
export type OperationTransferService = components["schemas"]["OperationTransferService"];
export type OperationUnregularizedService = components["schemas"]["OperationUnregularizedService"];
export type OperationUnplannedService = components["schemas"]["OperationUnplannedService"];
export type OperationUnplannedDetails = components["schemas"]["OperationUnplannedDetails"];
export type OperationUnplannedServicePage = components["schemas"]["OperationUnplannedServicePage"];
export type OperationUnplannedServiceInput =
  components["schemas"]["OperationUnplannedServiceInput"];
export type OperationRegularizationInput = components["schemas"]["OperationRegularizationInput"];
export type OperationRegularizationEvent = components["schemas"]["OperationRegularizationEvent"];
export type OperationRegularizationEventPage =
  components["schemas"]["OperationRegularizationEventPage"];
export type OperationRegularizationStatus = OperationUnplannedDetails["regularization"]["status"];
export type OperationExcursionService = components["schemas"]["OperationExcursionService"];
export type OperationExcursionPickup = components["schemas"]["OperationExcursionPickup"];
export type OperationDayPage = components["schemas"]["OperationDayPage"];
export type OperationDayIndicators = components["schemas"]["OperationDayIndicators"];
export type OperationIndicator = keyof OperationDayIndicators;
export type OperationAssignee = components["schemas"]["OperationAssignee"];
export type OperationStop = components["schemas"]["OperationStop"];
export type OperationAssignmentOwn = components["schemas"]["OperationAssignmentOwn"];
export type OperationAssignmentSupplier = components["schemas"]["OperationAssignmentSupplier"];
export type OperationAssignment = OperationAssignmentOwn | OperationAssignmentSupplier | null;
export type OperationEventAssignment = components["schemas"]["OperationEventAssignment"];
export type OperationAssignInput = components["schemas"]["OperationAssignInput"];
export type OperationTransitionInput = components["schemas"]["OperationTransitionInput"];
export type OperationRouteReviewInput = components["schemas"]["OperationRouteReviewInput"];
export type OperationNoShow = components["schemas"]["OperationNoShow"];
export type OperationNoShowInput = components["schemas"]["OperationNoShowInput"];
export type OperationNoShowContactAttempt = components["schemas"]["OperationNoShowContactAttempt"];
export type OperationNoShowContactAttemptInput =
  components["schemas"]["OperationNoShowContactAttemptInput"];
export type OperationNoShowChannel = components["schemas"]["OperationNoShowChannel"];
export type OperationNoShowResult = components["schemas"]["OperationNoShowResult"];
export type OperationNoShowEventEvidence = components["schemas"]["OperationNoShowEventEvidence"];
export type OperationSupplier = components["schemas"]["OperationSupplier"];
export type OperationSupplierList = components["schemas"]["OperationSupplierList"];
export type OperationUnavailability = components["schemas"]["OperationUnavailability"];
export type OperationUnavailabilityInput = components["schemas"]["OperationUnavailabilityInput"];
export type OperationDriver = components["schemas"]["OperationDriver"];
export type OperationDriverCreate = components["schemas"]["OperationDriverCreate"];
export type OperationDriverRevision = components["schemas"]["OperationDriverRevision"];
export type OperationDriverPage = components["schemas"]["OperationDriverPage"];
export type OperationDriverChange = components["schemas"]["OperationDriverChange"];
export type OperationDriverHistoryPage = components["schemas"]["OperationDriverHistoryPage"];
export type OperationVehicle = components["schemas"]["OperationVehicle"];
export type OperationVehicleCreate = components["schemas"]["OperationVehicleCreate"];
export type OperationVehicleRevision = components["schemas"]["OperationVehicleRevision"];
export type OperationVehiclePage = components["schemas"]["OperationVehiclePage"];
export type OperationVehicleChange = components["schemas"]["OperationVehicleChange"];
export type OperationVehicleHistoryPage = components["schemas"]["OperationVehicleHistoryPage"];
export type OperationResourceReason = components["schemas"]["OperationResourceReason"];
export type OperationDriverOption = components["schemas"]["OperationDriverOption"];
export type OperationVehicleOption = components["schemas"]["OperationVehicleOption"];
export type OperationMissionResources = components["schemas"]["OperationMissionResources"];
export type OperationEventMissionState = components["schemas"]["OperationEventMissionState"];
export type OperationServiceType = OperationService["type"];

export const NO_SHOW_CHANNELS = [
  "phone",
  "whatsapp",
  "email",
  "agency",
  "in_person",
] as const satisfies readonly OperationNoShowChannel[];

export const NO_SHOW_RESULTS = [
  "no_answer",
  "unreachable",
  "left_message",
  "contacted",
] as const satisfies readonly OperationNoShowResult[];

export const NO_SHOW_MAX_CONTACT_ATTEMPTS = 10;

const KNOWN_CHANGED_FIELDS = [
  "origin",
  "destination",
  "scheduled_at",
  "mode",
  "passengers",
  "flight",
  "lead_name",
  "excursion",
  "service_date",
  "shift",
  "lodging",
  "pickup",
  "supplier",
  "details",
] as const satisfies readonly components["schemas"]["OperationMissionEvent"]["changed_fields"][number][];
export type OperationChangedField = (typeof KNOWN_CHANGED_FIELDS)[number];
const KNOWN_CHANGED_FIELD_SET: ReadonlySet<string> = new Set(KNOWN_CHANGED_FIELDS);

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

function assertKnownOperationService(service: unknown): OperationService {
  if (
    typeof service === "object" &&
    service !== null &&
    ((service as { type?: unknown }).type === "transfer" ||
      (service as { type?: unknown }).type === "excursion")
  ) {
    return service as OperationService;
  }
  throw new ApiRequestError(
    422,
    "unsupported_service_type",
    es.operations.errors.unsupportedServiceType,
    { uncertain: false },
  );
}

function isKnownChangedField(field: string): field is OperationChangedField {
  return KNOWN_CHANGED_FIELD_SET.has(field);
}

export type ListOperationServicesFilter = {
  date: string;
  type?: OperationServiceType;
  planning_status?: OperationPlanningStatus;
  execution_status?: OperationExecutionStatus;
  mode?: "private" | "shared";
  indicator?: OperationIndicator;
  sort?: "time" | "priority";
  assignee?: Pick<OperationAssignee, "kind" | "id">;
  /** Lists only the services withdrawn from that date. */
  closed?: boolean;
  page?: number;
};

export type ListOperationSuppliersFilter = {
  service?: "transport" | "excursion";
  excursion_id?: string;
  mission_id?: string;
  supplier_id?: string;
};

export type ListOperationFleetFilter = {
  q?: string;
  active?: "true" | "false";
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
    ): Promise<OperationDayPage> {
      const mode = filters.type === "excursion" ? undefined : filters.mode;
      const result = await runPlatformCall<OperationDayPage>(
        (bounded) =>
          client.GET("/api/apollo/v1/operations/services", {
            params: {
              header: requireMembershipHeader(actor),
              query: {
                date: filters.date,
                ...(filters.type ? { type: filters.type } : {}),
                ...(filters.planning_status ? { planning_status: filters.planning_status } : {}),
                ...(filters.execution_status ? { execution_status: filters.execution_status } : {}),
                ...(mode ? { mode } : {}),
                ...(filters.assignee
                  ? { [`${filters.assignee.kind}_id`]: filters.assignee.id }
                  : {}),
                ...(filters.indicator ? { indicator: filters.indicator } : {}),
                ...(filters.sort === "priority" ? { sort: filters.sort } : {}),
                ...(filters.closed ? { closed: "true" as const } : {}),
                ...(filters.page && filters.page > 1 ? { page: filters.page } : {}),
              },
            },
            signal: bounded,
          }),
        es.operations.errors.loadListFailed,
        signal,
      );
      return {
        ...result,
        data: result.data.map(assertKnownOperationService),
      };
    },

    async getService(
      actor: Membership,
      id: string,
      signal?: AbortSignal,
    ): Promise<OperationService> {
      const result = await runPlatformCall<{ readonly data: unknown }>(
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
      return assertKnownOperationService(result.data);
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
          changed_fields: event.changed_fields.filter(isKnownChangedField),
        })),
      };
    },

    async listSuppliers(
      actor: Membership,
      filterOrSignal?: ListOperationSuppliersFilter | AbortSignal,
      maybeSignal?: AbortSignal,
    ): Promise<readonly OperationSupplier[]> {
      const filter = filterOrSignal instanceof AbortSignal ? undefined : filterOrSignal;
      const signal = filterOrSignal instanceof AbortSignal ? filterOrSignal : maybeSignal;
      const result = await runPlatformCall<OperationSupplierList>(
        (bounded) =>
          client.GET("/api/apollo/v1/operations/suppliers", {
            params: {
              header: requireMembershipHeader(actor),
              query: {
                ...(filter?.service ? { service: filter.service } : {}),
                ...(filter?.excursion_id ? { excursion_id: filter.excursion_id } : {}),
                ...(filter?.mission_id ? { mission_id: filter.mission_id } : {}),
                ...(filter?.supplier_id ? { supplier_id: filter.supplier_id } : {}),
              },
            },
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
      const result = await runPlatformCall<{ readonly data: unknown }>(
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
      return assertKnownOperationService(result.data);
    },

    async transitionMission(
      actor: Membership,
      csrf: string,
      missionId: string,
      input: OperationTransitionInput,
      signal?: AbortSignal,
    ): Promise<OperationService> {
      const result = await runPlatformCall<{ readonly data: unknown }>(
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
      return assertKnownOperationService(result.data);
    },

    async reviewRoute(
      actor: Membership,
      csrf: string,
      missionId: string,
      input: OperationRouteReviewInput,
      signal?: AbortSignal,
    ): Promise<OperationService> {
      const result = await runPlatformCall<{ readonly data: unknown }>(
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
      return assertKnownOperationService(result.data);
    },

    async recordNoShow(
      actor: Membership,
      csrf: string,
      missionId: string,
      input: OperationNoShowInput,
      signal?: AbortSignal,
    ): Promise<OperationService> {
      const result = await runPlatformCall<{ readonly data: unknown }>(
        (bounded) =>
          client.POST("/api/apollo/v1/operations/missions/{id}/no-show", {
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
      return assertKnownOperationService(result.data);
    },

    /** The server admits one status per query; without it, unresolved services come first. */
    listUnplannedServices(
      actor: Membership,
      filters: { regularization_status?: OperationRegularizationStatus; page?: number },
      signal?: AbortSignal,
    ): Promise<OperationUnplannedServicePage> {
      return runPlatformCall<OperationUnplannedServicePage>(
        (bounded) =>
          client.GET("/api/apollo/v1/operations/unplanned-services", {
            params: {
              header: requireMembershipHeader(actor),
              query: {
                ...(filters.regularization_status
                  ? { regularization_status: filters.regularization_status }
                  : {}),
                ...(filters.page && filters.page > 1 ? { page: filters.page } : {}),
              },
            },
            signal: bounded,
          }),
        es.operations.unplanned.errors.loadListFailed,
        signal,
      );
    },

    async registerUnplannedService(
      actor: Membership,
      csrf: string,
      input: OperationUnplannedServiceInput,
      signal?: AbortSignal,
    ): Promise<OperationUnplannedService> {
      const result = await runPlatformCall<{ readonly data: OperationUnplannedService }>(
        (bounded) =>
          client.POST("/api/apollo/v1/operations/unplanned-services", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body: input,
            signal: bounded,
          }),
        es.operations.unplanned.errors.registerFailed,
        signal,
      );
      return result.data;
    },

    async regularizeUnplannedService(
      actor: Membership,
      csrf: string,
      serviceId: string,
      input: OperationRegularizationInput,
      signal?: AbortSignal,
    ): Promise<OperationUnplannedService> {
      const result = await runPlatformCall<{ readonly data: OperationUnplannedService }>(
        (bounded) =>
          client.POST("/api/apollo/v1/operations/unplanned-services/{id}/regularization", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id: serviceId } },
            body: input,
            signal: bounded,
          }),
        es.operations.unplanned.errors.regularizeFailed,
        signal,
      );
      return result.data;
    },

    getRegularizationEvents(
      actor: Membership,
      serviceId: string,
      page = 1,
      signal?: AbortSignal,
    ): Promise<OperationRegularizationEventPage> {
      return runPlatformCall<OperationRegularizationEventPage>(
        (bounded) =>
          client.GET("/api/apollo/v1/operations/unplanned-services/{id}/regularization-events", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id: serviceId },
              query: page > 1 ? { page } : {},
            },
            signal: bounded,
          }),
        es.operations.unplanned.history.errorTitle,
        signal,
      );
    },

    async getMissionResources(
      actor: Membership,
      missionId: string,
      signal?: AbortSignal,
    ): Promise<OperationMissionResources> {
      const result = await runPlatformCall<{ readonly data: OperationMissionResources }>(
        (bounded) =>
          client.GET("/api/apollo/v1/operations/missions/{id}/resources", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id: missionId },
            },
            signal: bounded,
          }),
        es.operations.errors.loadResourcesFailed,
        signal,
      );
      return result.data;
    },

    listDrivers(
      actor: Membership,
      filters: ListOperationFleetFilter = {},
      signal?: AbortSignal,
    ): Promise<OperationDriverPage> {
      return runPlatformCall<OperationDriverPage>(
        (bounded) =>
          client.GET("/api/apollo/v1/operations/drivers", {
            params: {
              header: requireMembershipHeader(actor),
              query: {
                ...(filters.q?.trim() ? { q: filters.q.trim().slice(0, 80) } : {}),
                ...(filters.active ? { active: filters.active } : {}),
                ...(filters.page && filters.page > 1 ? { page: filters.page } : {}),
              },
            },
            signal: bounded,
          }),
        es.operations.drivers.errorTitle,
        signal,
      );
    },

    async getDriver(actor: Membership, id: string, signal?: AbortSignal): Promise<OperationDriver> {
      const result = await runPlatformCall<{ readonly data: OperationDriver }>(
        (bounded) =>
          client.GET("/api/apollo/v1/operations/drivers/{id}", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
            },
            signal: bounded,
          }),
        es.operations.drivers.errorTitle,
        signal,
      );
      return result.data;
    },

    async createDriver(
      actor: Membership,
      csrf: string,
      input: OperationDriverCreate,
      signal?: AbortSignal,
    ): Promise<OperationDriver> {
      const result = await runPlatformCall<{ readonly data: OperationDriver }>(
        (bounded) =>
          client.POST("/api/apollo/v1/operations/drivers", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body: input,
            signal: bounded,
          }),
        es.operations.drivers.saveError,
        signal,
      );
      return result.data;
    },

    async reviseDriver(
      actor: Membership,
      csrf: string,
      id: string,
      input: OperationDriverRevision,
      signal?: AbortSignal,
    ): Promise<OperationDriver> {
      const result = await runPlatformCall<{ readonly data: OperationDriver }>(
        (bounded) =>
          client.PATCH("/api/apollo/v1/operations/drivers/{id}", {
            params: {
              header: requireWriteHeaders(actor, csrf),
              path: { id },
            },
            body: input,
            signal: bounded,
          }),
        es.operations.drivers.saveError,
        signal,
      );
      return result.data;
    },

    getDriverHistory(
      actor: Membership,
      id: string,
      page = 1,
      signal?: AbortSignal,
    ): Promise<OperationDriverHistoryPage> {
      return runPlatformCall<OperationDriverHistoryPage>(
        (bounded) =>
          client.GET("/api/apollo/v1/operations/drivers/{id}/history", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
              query: page > 1 ? { page } : {},
            },
            signal: bounded,
          }),
        es.operations.fleet.historyErrorTitle,
        signal,
      );
    },

    listVehicles(
      actor: Membership,
      filters: ListOperationFleetFilter = {},
      signal?: AbortSignal,
    ): Promise<OperationVehiclePage> {
      return runPlatformCall<OperationVehiclePage>(
        (bounded) =>
          client.GET("/api/apollo/v1/operations/vehicles", {
            params: {
              header: requireMembershipHeader(actor),
              query: {
                ...(filters.q?.trim() ? { q: filters.q.trim().slice(0, 80) } : {}),
                ...(filters.active ? { active: filters.active } : {}),
                ...(filters.page && filters.page > 1 ? { page: filters.page } : {}),
              },
            },
            signal: bounded,
          }),
        es.operations.vehicles.errorTitle,
        signal,
      );
    },

    async getVehicle(
      actor: Membership,
      id: string,
      signal?: AbortSignal,
    ): Promise<OperationVehicle> {
      const result = await runPlatformCall<{ readonly data: OperationVehicle }>(
        (bounded) =>
          client.GET("/api/apollo/v1/operations/vehicles/{id}", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
            },
            signal: bounded,
          }),
        es.operations.vehicles.errorTitle,
        signal,
      );
      return result.data;
    },

    async createVehicle(
      actor: Membership,
      csrf: string,
      input: OperationVehicleCreate,
      signal?: AbortSignal,
    ): Promise<OperationVehicle> {
      const result = await runPlatformCall<{ readonly data: OperationVehicle }>(
        (bounded) =>
          client.POST("/api/apollo/v1/operations/vehicles", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body: input,
            signal: bounded,
          }),
        es.operations.vehicles.saveError,
        signal,
      );
      return result.data;
    },

    async reviseVehicle(
      actor: Membership,
      csrf: string,
      id: string,
      input: OperationVehicleRevision,
      signal?: AbortSignal,
    ): Promise<OperationVehicle> {
      const result = await runPlatformCall<{ readonly data: OperationVehicle }>(
        (bounded) =>
          client.PATCH("/api/apollo/v1/operations/vehicles/{id}", {
            params: {
              header: requireWriteHeaders(actor, csrf),
              path: { id },
            },
            body: input,
            signal: bounded,
          }),
        es.operations.vehicles.saveError,
        signal,
      );
      return result.data;
    },

    getVehicleHistory(
      actor: Membership,
      id: string,
      page = 1,
      signal?: AbortSignal,
    ): Promise<OperationVehicleHistoryPage> {
      return runPlatformCall<OperationVehicleHistoryPage>(
        (bounded) =>
          client.GET("/api/apollo/v1/operations/vehicles/{id}/history", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
              query: page > 1 ? { page } : {},
            },
            signal: bounded,
          }),
        es.operations.fleet.historyErrorTitle,
        signal,
      );
    },
  };
}

export type OperationsApi = ReturnType<typeof createOperationsApi>;
