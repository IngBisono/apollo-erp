import { es } from "../i18n/es";
import type { Membership } from "./identity-response";
import { requireMembershipHeader, requireWriteHeaders, runPlatformCall } from "./platform-call";
import { createPlatformClient } from "./platform-client";
import type { components, operations } from "./platform-v1.generated";

type Schemas = components["schemas"];
type ListQuery = operations["listOperationServiceCosts"]["parameters"]["query"];

export type ServiceCost = Schemas["OperationServiceCost"];
export type ServiceCostPage = Schemas["OperationServiceCostPage"];
export type ServiceCostOption = Schemas["OperationServiceCostCandidate"];
export type ServiceCostOptions = Schemas["OperationServiceCostOptionsResponse"]["data"];
export type ServiceCostChoice = Schemas["OperationServiceCostChoice"];
export type SupplierServiceStatus = Schemas["OperationSupplierService"]["cost"]["status"];

export type SupplierService = Schemas["OperationSupplierService"];
export type SupplierServicePage = Schemas["OperationSupplierServicePage"];
export function createServiceCostsApi(
  origin = typeof window !== "undefined" ? window.location.origin : "http://localhost",
  transport: typeof fetch = fetch,
) {
  const client = createPlatformClient(origin, transport);
  const copy = es.operations.costs;

  return {
    list(
      actor: Membership,
      { page = 1, ...filters }: Omit<ListQuery, "page"> & { page?: number },
      signal?: AbortSignal,
    ): Promise<SupplierServicePage> {
      const query = { ...filters, ...(page > 1 ? { page } : {}) };
      return runPlatformCall(
        (bounded) =>
          client.GET("/api/apollo/v1/operations/service-costs", {
            params: { header: requireMembershipHeader(actor), query },
            signal: bounded,
          }),
        copy.list.errorTitle,
        signal,
      );
    },

    /** Last entry first: the first one of page 1 is the current cost. */
    history(
      actor: Membership,
      id: string,
      page = 1,
      signal?: AbortSignal,
    ): Promise<ServiceCostPage> {
      return runPlatformCall(
        (bounded) =>
          client.GET("/api/apollo/v1/operations/services/{id}/costs", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
              query: page > 1 ? { page } : {},
            },
            signal: bounded,
          }),
        copy.errorTitle,
        signal,
      );
    },

    async options(
      actor: Membership,
      id: string,
      signal?: AbortSignal,
    ): Promise<ServiceCostOptions> {
      const result = await runPlatformCall<Schemas["OperationServiceCostOptionsResponse"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/operations/services/{id}/cost-options", {
            params: { header: requireMembershipHeader(actor), path: { id } },
            signal: bounded,
          }),
        copy.choice.optionsError,
        signal,
      );
      return result.data;
    },

    async choose(
      actor: Membership,
      csrf: string,
      id: string,
      body: ServiceCostChoice,
    ): Promise<ServiceCost> {
      const result = await runPlatformCall<Schemas["OperationServiceCostResponse"]>(
        (bounded) =>
          client.POST("/api/apollo/v1/operations/services/{id}/costs", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal: bounded,
          }),
        copy.choice.failed,
      );
      return result.data;
    },
  };
}

export type ServiceCostsApi = ReturnType<typeof createServiceCostsApi>;
