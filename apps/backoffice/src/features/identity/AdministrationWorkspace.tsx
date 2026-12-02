import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AdministrationQueriesApi } from "../../api/administration-api";
import { hasAdministrationQueryAccess } from "../../api/administration-response";
import type { AdministrationWritesApi } from "../../api/administration-write-api";
import type { Membership } from "../../api/identity-response";
import {
  createMfaAdministrationApi,
  isMfaAccessDenied,
  isMfaSessionLoss,
  type MfaAdministrationApi,
} from "../../api/mfa-administration-api";
import type { SupportApi } from "../../api/support-api";
import { AdministrationEditor } from "./AdministrationEditor";
import { AdministrationQueries } from "./AdministrationQueries";
import type { EditorTarget } from "./administration-intent";
import { MfaRecoveryAdministration } from "./MfaRecoveryAdministration";
import { SupportAdministration } from "./SupportAdministration";
import type { SupportWriteState } from "./support-intent";
import type { MfaRecoveryProtection, MfaRecoveryTarget } from "./use-mfa-administration";

export function AdministrationWorkspace({
  queries,
  writes,
  actor,
  csrf,
  onFailure,
  supportApi,
  mfaApi,
  actorUserId,
  onProtectionChange,
  onSupportWriteChange,
  verifyMfaAccess,
}: {
  queries: AdministrationQueriesApi;
  writes: AdministrationWritesApi;
  actor: Membership;
  csrf: string;
  onFailure: (error: unknown) => void;
  supportApi?: SupportApi;
  mfaApi?: MfaAdministrationApi;
  actorUserId?: number;
  onProtectionChange?: (protection: MfaRecoveryProtection) => void;
  onSupportWriteChange?: (state: SupportWriteState) => void;
  verifyMfaAccess: (signal: AbortSignal) => Promise<void>;
}) {
  const defaultMfaApi = useMemo(() => createMfaAdministrationApi(), []);
  const recoveryApi = mfaApi ?? defaultMfaApi;
  const actorKey = JSON.stringify(actor);
  const owner = useMemo(
    () => ({ actor, actorKey, actorUserId, csrf, recoveryApi, verifyMfaAccess }),
    [actor, actorKey, actorUserId, csrf, recoveryApi, verifyMfaAccess],
  );
  const [recovery, setRecovery] = useState<{
    target: MfaRecoveryTarget;
    owner: typeof owner;
  } | null>(null);
  const [editor, setEditor] = useState<{ target: EditorTarget | null } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [critical, setCritical] = useState(false);
  const [supportEditorOpen, setSupportEditorOpen] = useState(false);
  const protectRecovery = useRef(false);
  const retiredNow = useRef(false);
  const authority = useRef<{ owner: typeof owner; signal: AbortSignal } | null>(null);
  const [retired, setRetired] = useState(false);
  useLayoutEffect(() => {
    const controller = new AbortController();
    authority.current = { owner, signal: controller.signal };
    return () => {
      controller.abort();
      authority.current = null;
    };
  }, [owner]);
  function changeProtection(protection: MfaRecoveryProtection) {
    protectRecovery.current = protection !== "none";
    setCritical(protection === "pending" || protection === "oversized-retry");
    onProtectionChange?.(protection);
  }
  const retire = useCallback(
    (error: unknown) => {
      if (retiredNow.current) return;
      retiredNow.current = true;
      setRetired(true);
      onFailure(error);
    },
    [onFailure],
  );
  const queryFailure = useCallback(
    (error: unknown) => {
      const scope = authority.current;
      if (scope?.owner !== owner) return;
      if (isMfaSessionLoss(error) || !protectRecovery.current) {
        retire(error);
      } else if (isMfaAccessDenied(error)) {
        // A later directory read can succeed with reduced scope while this check is pending.
        const { signal } = scope;
        void owner.verifyMfaAccess(signal).catch((denial: unknown) => {
          if (!signal.aborted && (isMfaSessionLoss(denial) || isMfaAccessDenied(denial)))
            retire(denial);
        });
      }
    },
    [owner, retire],
  );
  const verifyAccess = useCallback(
    async (signal: AbortSignal) => {
      await queries.directory(actor, 1, signal);
    },
    [actor, queries],
  );
  const inviteTrigger = useId();
  const openerId = useRef<string | null>(null);
  const workspace = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (editor || recovery || !openerId.current) return;
    // Controls are recreated when the editor closes. Resolve the current node,
    // never focus a detached element or a control outside this workspace.
    const opener = document.getElementById(openerId.current);
    if (opener && workspace.current?.contains(opener)) opener.focus();
    // A directory refresh may leave the recreated trigger disabled. Native
    // focus then does nothing, so restore a predictable workspace fallback.
    if (document.activeElement !== opener) workspace.current?.focus();
    openerId.current = null;
  }, [editor, recovery]);
  function edit(target: EditorTarget | null) {
    openerId.current = document.activeElement?.id || null;
    setEditor({ target });
  }
  const managing = hasAdministrationQueryAccess(actor, "identity.members.manage");
  const globalManaging = hasAdministrationQueryAccess(actor, "identity.members.manage", true);
  const currentRecovery = recovery?.owner === owner && globalManaging ? recovery : null;
  useEffect(() => {
    if (recovery && !currentRecovery) setRecovery(null);
  }, [recovery, currentRecovery]);
  const openRecovery =
    globalManaging && !editor && !recovery && !supportEditorOpen
      ? (target: MfaRecoveryTarget) => {
          openerId.current = document.activeElement?.id || null;
          setRecovery({ target: Object.freeze({ ...target }), owner });
        }
      : undefined;
  if (retired) return null;
  return (
    <div ref={workspace} tabIndex={-1}>
      {managing && !editor && !recovery && (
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
          verifyAccess={verifyAccess}
        />
      )}
      {currentRecovery && (
        <MfaRecoveryAdministration
          api={recoveryApi}
          actor={actor}
          csrf={csrf}
          target={currentRecovery.target}
          actorUserId={actorUserId}
          onClose={() => setRecovery(null)}
          onFailure={retire}
          verifyAccess={verifyMfaAccess}
          onProtectionChange={changeProtection}
        />
      )}
      {supportEditorOpen && (
        <p role="status" className="help">
          Cierra el cambio de soporte antes de autorizar una recuperación MFA.
        </p>
      )}
      <AdministrationQueries
        key={refresh}
        api={queries}
        actor={actor}
        actionPrefix={inviteTrigger}
        focusResults={!editor && !recovery}
        disabled={critical}
        onFailure={queryFailure}
        onEdit={
          managing && !editor && !recovery
            ? (snapshot) => edit({ kind: "revise", snapshot })
            : undefined
        }
        onAdd={
          managing && !editor && !recovery
            ? (snapshot) => edit({ kind: "create", snapshot })
            : undefined
        }
        actorUserId={actorUserId}
        onMfaRecovery={openRecovery}
      />
      {supportApi && (
        <SupportAdministration
          api={supportApi}
          actor={actor}
          csrf={csrf}
          onFailure={onFailure}
          onWriteChange={onSupportWriteChange}
          onEditorChange={setSupportEditorOpen}
          recoveryOpen={!!recovery}
          onMfaRecovery={openRecovery}
          actorUserId={actorUserId}
        />
      )}
    </div>
  );
}
