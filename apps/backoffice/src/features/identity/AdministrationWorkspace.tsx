import { useState } from "react";
import type { AdministrationQueriesApi } from "../../api/administration-api";
import { hasAdministrationQueryAccess } from "../../api/administration-response";
import type { AdministrationWritesApi } from "../../api/administration-write-api";
import type { Membership } from "../../api/identity-response";
import { AdministrationEditor } from "./AdministrationEditor";
import { AdministrationQueries } from "./AdministrationQueries";
import type { EditorTarget } from "./administration-intent";

export function AdministrationWorkspace({
  queries,
  writes,
  actor,
  csrf,
  onFailure,
}: {
  queries: AdministrationQueriesApi;
  writes: AdministrationWritesApi;
  actor: Membership;
  csrf: string;
  onFailure: (error: unknown) => void;
}) {
  const [editor, setEditor] = useState<{ target: EditorTarget | null } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const managing = hasAdministrationQueryAccess(actor, "identity.members.manage");
  return (
    <>
      {managing && !editor && (
        <button type="button" onClick={() => setEditor({ target: null })}>
          Invitar nueva cuenta
        </button>
      )}
      {managing && editor && (
        <AdministrationEditor
          api={writes}
          actor={actor}
          csrf={csrf}
          target={editor.target}
          onClose={() => setEditor(null)}
          onFailure={onFailure}
          onSaved={() => setRefresh((value) => value + 1)}
          verifyAccess={async (signal) => {
            await queries.directory(actor, 1, signal);
          }}
        />
      )}
      <AdministrationQueries
        key={refresh}
        api={queries}
        actor={actor}
        onFailure={onFailure}
        onEdit={
          managing && !editor
            ? (snapshot) => setEditor({ target: { kind: "revise", snapshot } })
            : undefined
        }
        onAdd={
          managing && !editor
            ? (snapshot) => setEditor({ target: { kind: "create", snapshot } })
            : undefined
        }
      />
    </>
  );
}
