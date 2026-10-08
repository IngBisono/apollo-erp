import type { createPlatformClient } from "../src/api/platform-client";
import type { components } from "../src/api/platform-v1.generated";
import type { createSessionApi } from "../src/api/session-api";

// Compiled by the frontend's real TypeScript, never executed as an HTTP test.
export function checkPlatformTypes(api: ReturnType<typeof createPlatformClient>) {
  void api.GET("/api/apollo/v1/session");
  void api.GET("/api/apollo/v1/identity/security-events", {
    params: { header: { "X-Apollo-Membership": "membership" }, query: { page: 2 } },
  });
  // @ts-expect-error No arbitrary endpoint exists in the generated contract.
  void api.GET("/api/apollo/v1/identity/private-passwords");
  // @ts-expect-error Security journal is read-only.
  void api.DELETE("/api/apollo/v1/identity/security-events");
  // @ts-expect-error A mutation must explicitly provide its CSRF header.
  void api.POST("/api/apollo/v1/session/logout", {});
  // @ts-expect-error A context-bound query must supply its selected membership.
  void api.GET("/api/apollo/v1/identity/security-events", {});
  // @ts-expect-error There is no separate audit role.
  const unsupportedProfile: components["schemas"]["Profile"] = "auditor";
  void unsupportedProfile;
  const invalidLogin: components["schemas"]["LoginInput"] = {
    email: "synthetic@example.invalid",
    password: "synthetic-only",
    // @ts-expect-error Operator selection is server configuration, not login input.
    operator_id: "operator-b",
  };
  void invalidLogin;
}

export function checkSessionAdapterTypes(api: ReturnType<typeof createSessionApi>) {
  void api.read();
  void api.login("csrf", {
    email: "synthetic@example.invalid",
    password: "synthetic-only",
    code: "123456",
  });
  void api.logout("csrf");
  // @ts-expect-error A login cannot omit the required credentials.
  void api.login("csrf", { email: "synthetic@example.invalid" });
  void api.login("csrf", {
    email: "synthetic@example.invalid",
    password: "synthetic-only",
    // @ts-expect-error The session boundary cannot select another operator.
    operator_id: "other",
  });
}
