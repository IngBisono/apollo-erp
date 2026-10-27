import { useEffect, useId, useRef, useState } from "react";
import type { AdministrationQueriesApi } from "../../api/administration-api";
import { hasAdministrationQueryAccess } from "../../api/administration-response";
import type { AdministrationWritesApi } from "../../api/administration-write-api";
import type { Membership } from "../../api/identity-response";
import type { SupportApi } from "../../api/support-api";
import { AdministrationEditor } from "./AdministrationEditor";
import { AdministrationQueries } from "./AdministrationQueries";
import type { EditorTarget } from "./administration-intent";
import { SupportAdministration } from "./SupportAdministration";

export function AdministrationWorkspace({
  queries,
  writes,
  actor,
  csrf,
  onFailure,
  supportApi,
}: {
  queries: AdministrationQueriesApi;
  writes: AdministrationWritesApi;
  actor: Membership;
  csrf: string;
  onFailure: (error: unknown) => void;
  supportApi?: SupportApi;
}) {
  const [editor, setEditor] = useState<{ target: EditorTarget | null } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const inviteTrigger = useId();
  const openerId = useRef<string | null>(null);
  const workspace = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (editor || !openerId.current) return;
    // Controls are recreated when the editor closes. Resolve the current node,
    // never focus a detached element or a control outside this workspace.
    const opener = document.getElementById(openerId.current);
    if (opener && workspace.current?.contains(opener)) opener.focus();
    // A directory refresh may leave the recreated trigger disabled. Native
    // focus then does nothing, so restore a predictable workspace fallback.
    if (document.activeElement !== opener) workspace.current?.focus();
    openerId.current = null;
  }, [editor]);
  function edit(target: EditorTarget | null) {
    openerId.current = document.activeElement?.id || null;
    setEditor({ target });
  }
  const managing = hasAdministrationQueryAccess(actor, "identity.members.manage");
  return (
    <div ref={workspace} tabIndex={-1}>
      {managing && !editor && (
        <button id={inviteTrigger} type="button" onClick={() => edit(null)}>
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
        actionPrefix={inviteTrigger}
        focusResults={!editor}
        onFailure={onFailure}
        onEdit={managing && !editor ? (snapshot) => edit({ kind: "revise", snapshot }) : undefined}
        onAdd={managing && !editor ? (snapshot) => edit({ kind: "create", snapshot }) : undefined}
      />
      {supportApi && (
        <SupportAdministration api={supportApi} actor={actor} csrf={csrf} onFailure={onFailure} />
      )}
    </div>
  );
}
