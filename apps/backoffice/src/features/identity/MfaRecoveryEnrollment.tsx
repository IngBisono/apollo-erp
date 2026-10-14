import { useMemo } from "react";
import type { createSessionApi } from "../../api/session-api";
import { MfaEnrollmentScreen } from "./MfaEnrollmentScreen";
import { MfaRecoveryCredentialsForm } from "./MfaRecoveryCredentialsForm";

export type MfaRecoveryEnrollmentApi = Pick<
  ReturnType<typeof createSessionApi>,
  "read" | "startRecoveryEnrollment" | "confirmRecoveryEnrollment"
>;

export function MfaRecoveryEnrollment({
  api,
  onExit,
}: {
  api: MfaRecoveryEnrollmentApi;
  onExit: () => void;
}) {
  const flow = useMemo(
    () => ({
      read: api.read,
      startEnrollment: api.startRecoveryEnrollment,
      confirmEnrollment: api.confirmRecoveryEnrollment,
    }),
    [api],
  );
  return (
    <MfaEnrollmentScreen
      api={flow}
      onExit={onExit}
      credentials={MfaRecoveryCredentialsForm}
      recovery
    />
  );
}
