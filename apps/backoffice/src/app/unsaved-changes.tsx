import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { es } from "../i18n/es";

type UnsavedChangesContextValue = {
  setDirty: (sourceId: string, dirty: boolean) => void;
  hasUnsavedChanges: () => boolean;
  anyDirty: boolean;
  requestLeaveConfirmation: (onConfirmLeave: () => void) => void;
};

const UnsavedChangesContext = createContext<UnsavedChangesContextValue>({
  setDirty: () => {},
  hasUnsavedChanges: () => false,
  anyDirty: false,
  requestLeaveConfirmation: (onConfirmLeave) => onConfirmLeave(),
});

export function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const dirtySourcesRef = useRef<Set<string>>(new Set());
  const pendingActionRef = useRef<(() => void) | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [anyDirty, setAnyDirty] = useState(false);

  const setDirty = useCallback((sourceId: string, dirty: boolean) => {
    if (dirty) {
      dirtySourcesRef.current.add(sourceId);
    } else {
      dirtySourcesRef.current.delete(sourceId);
    }
    const nextAnyDirty = dirtySourcesRef.current.size > 0;
    setAnyDirty((prev) => (prev === nextAnyDirty ? prev : nextAnyDirty));
  }, []);

  const hasUnsavedChanges = useCallback(() => dirtySourcesRef.current.size > 0, []);

  const requestLeaveConfirmation = useCallback((onConfirmLeave: () => void) => {
    if (dirtySourcesRef.current.size === 0) {
      onConfirmLeave();
      return;
    }
    pendingActionRef.current = onConfirmLeave;
    setConfirmOpen(true);
  }, []);

  return (
    <UnsavedChangesContext.Provider
      value={{ setDirty, hasUnsavedChanges, anyDirty, requestLeaveConfirmation }}
    >
      {children}
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (!open) {
            pendingActionRef.current = null;
          }
          setConfirmOpen(open);
        }}
        title={es.patterns.unsavedChanges.title}
        description={es.patterns.unsavedChanges.description}
        confirmLabel={es.patterns.unsavedChanges.confirmLeave}
        cancelLabel={es.patterns.unsavedChanges.cancelStay}
        tone="danger"
        onConfirm={() => {
          const action = pendingActionRef.current;
          pendingActionRef.current = null;
          dirtySourcesRef.current.clear();
          setAnyDirty(false);
          setConfirmOpen(false);
          action?.();
        }}
      />
    </UnsavedChangesContext.Provider>
  );
}

export function useUnsavedChangesRegistry(sourceId: string, dirty: boolean) {
  const ctx = useContext(UnsavedChangesContext);

  useLayoutEffect(() => {
    ctx.setDirty(sourceId, dirty);
    return () => {
      ctx.setDirty(sourceId, false);
    };
  }, [ctx, dirty, sourceId]);

  return ctx;
}

export function useUnsavedChangesController() {
  return useContext(UnsavedChangesContext);
}
