import { useState } from "react";
import type { AdministrationQueriesApi } from "../../api/administration-api";
import type { AdministrationWritesApi } from "../../api/administration-write-api";
import type { IdentityApi } from "../../api/identity-api";
import type { Identity, Membership } from "../../api/identity-response";
import type { createSessionApi } from "../../api/session-api";
import type { SupportApi } from "../../api/support-api";
import { MfaEnrollment } from "./MfaEnrollment";
import { MfaRecoveryEnrollment } from "./MfaRecoveryEnrollment";
import { PasswordRecovery } from "./PasswordRecovery";
import { SessionAccess } from "./SessionAccess";

export function AccessWorkspace({
  api,
  ...queries
}: {
  api: ReturnType<typeof createSessionApi>;
  identityApi?: IdentityApi;
  administrationApi?: AdministrationQueriesApi;
  administrationWrites?: AdministrationWritesApi;
  supportApi?: SupportApi;
  initialContext?: "business" | "support";
  onAuthSync?: (
    csrfToken: string | null,
    identity: Identity | null,
    membership: Membership | null,
  ) => void;
  onOpenBusinessApp?: () => void;
}) {
  const [mode, setMode] = useState<"access" | "mfa" | "recovery" | "mfa-recovery">("access");
  // Different screens unmount their requests and secrets before the next read.
  return mode === "mfa" ? (
    <MfaEnrollment api={api} onExit={() => setMode("access")} />
  ) : mode === "mfa-recovery" ? (
    <MfaRecoveryEnrollment api={api} onExit={() => setMode("access")} />
  ) : mode === "recovery" ? (
    <PasswordRecovery api={api} onExit={() => setMode("access")} />
  ) : (
    <SessionAccess
      api={api}
      {...queries}
      onConfigureMfa={() => setMode("mfa")}
      onRecoverPassword={() => setMode("recovery")}
      onRecoverMfa={() => setMode("mfa-recovery")}
    />
  );
}
