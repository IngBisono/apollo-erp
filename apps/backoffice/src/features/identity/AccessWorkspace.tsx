import { useState } from "react";
import type { AdministrationQueriesApi } from "../../api/administration-api";
import type { AdministrationWritesApi } from "../../api/administration-write-api";
import type { IdentityApi } from "../../api/identity-api";
import type { createSessionApi } from "../../api/session-api";
import { MfaEnrollment } from "./MfaEnrollment";
import { SessionAccess } from "./SessionAccess";

export function AccessWorkspace({
  api,
  ...queries
}: {
  api: ReturnType<typeof createSessionApi>;
  identityApi?: IdentityApi;
  administrationApi?: AdministrationQueriesApi;
  administrationWrites?: AdministrationWritesApi;
}) {
  const [configure, setConfigure] = useState(false);
  // Different screens unmount their requests and secrets before the next read.
  return configure ? (
    <MfaEnrollment api={api} onExit={() => setConfigure(false)} />
  ) : (
    <SessionAccess api={api} {...queries} onConfigureMfa={() => setConfigure(true)} />
  );
}
