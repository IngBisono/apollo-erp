import { MfaCredentialsForm } from "./MfaCredentialsForm";
import { MfaEnrollmentScreen } from "./MfaEnrollmentScreen";
import type { MfaEnrollmentApi } from "./use-mfa-enrollment";

export function MfaEnrollment({ api, onExit }: { api: MfaEnrollmentApi; onExit: () => void }) {
  return <MfaEnrollmentScreen api={api} onExit={onExit} credentials={MfaCredentialsForm} />;
}
