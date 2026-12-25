import { useMemo, useSyncExternalStore } from "react";
import { createReservationsApi } from "../../api/reservations-api";
import { VoucherSettingsView } from "../../features/reservations/VoucherSettingsView";
import { es } from "../../i18n/es";
import type { AuthGateway } from "../auth-gateway";
import { useRouteMetadata } from "../BusinessLayout";
import { hasSectionAccess } from "../navigation";
import { SectionUnavailablePage } from "./SectionUnavailablePage";

export function SettingsPage({ authGateway }: { authGateway: AuthGateway }) {
  const snapshot = useSyncExternalStore(
    authGateway.subscribe,
    authGateway.getSnapshot,
    authGateway.getSnapshot,
  );
  if (snapshot.status !== "ready") return null;
  if (!hasSectionAccess(snapshot.membership, "settings"))
    return <SectionUnavailablePage sectionId="settings" authGateway={authGateway} />;
  return <AuthorizedSettings membership={snapshot.membership} csrfToken={snapshot.csrfToken} />;
}

function AuthorizedSettings(
  props: Pick<Parameters<typeof VoucherSettingsView>[0], "membership" | "csrfToken">,
) {
  const headingRef = useRouteMetadata(es.routes.settings.heading);
  const reservationsApi = useMemo(() => createReservationsApi(), []);
  return (
    <VoucherSettingsView
      key={props.membership.id}
      {...props}
      reservationsApi={reservationsApi}
      headingRef={headingRef}
    />
  );
}
