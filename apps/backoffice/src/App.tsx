import type { ZonesApi } from "./api/zones-v1";
import { ApplicationShell } from "./components/ApplicationShell";
import { ZoneWorkspace } from "./features/zones/ZoneWorkspace";

export function App({ api }: { api: ZonesApi }) {
  return (
    <ApplicationShell>
      <ZoneWorkspace api={api} />
    </ApplicationShell>
  );
}
