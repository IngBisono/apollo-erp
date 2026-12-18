import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { es } from "../i18n/es";

export type UnsavedLeavePrompt = {
  title?: string;
  description?: string;
  confirmLabel?: string;
};

type UnsavedChangesContextValue = {
  setDirty: (sourceId: string, dirty: boolean, prompt?: UnsavedLeavePrompt) => void;
  clearAllDirty: () => void;
  hasUnsavedChanges: () => boolean;
  getActivePrompt: () => UnsavedLeavePrompt | undefined;
  anyDirty: boolean;
  requestLeaveConfirmation: (onConfirmLeave: () => void) => void;
};

const UnsavedChangesContext = createContext<UnsavedChangesContextValue>({
  setDirty: () => {},
  clearAllDirty: () => {},
  hasUnsavedChanges: () => false,
  getActivePrompt: () => undefined,
  anyDirty: false,
  requestLeaveConfirmation: (onConfirmLeave) => onConfirmLeave(),
});

function pickActivePrompt(
  sources: ReadonlyMap<string, UnsavedLeavePrompt | undefined>,
): UnsavedLeavePrompt | undefined {
  for (const prompt of sources.values()) {
    if (prompt) {
      return prompt;
    }
  }
  return undefined;
}

export function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const dirtySourcesRef = useRef<Map<string, UnsavedLeavePrompt | undefined>>(new Map());
  const pendingActionRef = useRef<(() => void) | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [anyDirty, setAnyDirty] = useState(false);
  const [activePrompt, setActivePrompt] = useState<UnsavedLeavePrompt | undefined>(undefined);

  const setDirty = useCallback((sourceId: string, dirty: boolean, prompt?: UnsavedLeavePrompt) => {
    if (dirty) {
      dirtySourcesRef.current.set(sourceId, prompt);
    } else {
      dirtySourcesRef.current.delete(sourceId);
    }
    const nextAnyDirty = dirtySourcesRef.current.size > 0;
    setAnyDirty((prev) => (prev === nextAnyDirty ? prev : nextAnyDirty));
  }, []);

  const clearAllDirty = useCallback(() => {
    dirtySourcesRef.current.clear();
    setAnyDirty((prev) => (prev ? false : prev));
  }, []);

  const hasUnsavedChanges = useCallback(() => dirtySourcesRef.current.size > 0, []);

  const getActivePrompt = useCallback(() => pickActivePrompt(dirtySourcesRef.current), []);

  const requestLeaveConfirmation = useCallback((onConfirmLeave: () => void) => {
    if (dirtySourcesRef.current.size === 0) {
      onConfirmLeave();
      return;
    }
    setActivePrompt(pickActivePrompt(dirtySourcesRef.current));
    pendingActionRef.current = onConfirmLeave;
    setConfirmOpen(true);
  }, []);

  const value = useMemo<UnsavedChangesContextValue>(
    () => ({
      setDirty,
      clearAllDirty,
      hasUnsavedChanges,
      getActivePrompt,
      anyDirty,
      requestLeaveConfirmation,
    }),
    [
      anyDirty,
      clearAllDirty,
      getActivePrompt,
      hasUnsavedChanges,
      requestLeaveConfirmation,
      setDirty,
    ],
  );

  return (
    <UnsavedChangesContext.Provider value={value}>
      {children}
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (!open) {
            pendingActionRef.current = null;
          }
          setConfirmOpen(open);
        }}
        title={activePrompt?.title ?? es.patterns.unsavedChanges.title}
        description={activePrompt?.description ?? es.patterns.unsavedChanges.description}
        confirmLabel={activePrompt?.confirmLabel ?? es.patterns.unsavedChanges.confirmLeave}
        cancelLabel={es.patterns.unsavedChanges.cancelStay}
        tone="danger"
        onConfirm={() => {
          const action = pendingActionRef.current;
          pendingActionRef.current = null;
          clearAllDirty();
          setConfirmOpen(false);
          action?.();
        }}
      />
    </UnsavedChangesContext.Provider>
  );
}

export function useUnsavedChangesRegistry(
  sourceId: string,
  dirty: boolean,
  prompt?: UnsavedLeavePrompt,
) {
  const {
    setDirty,
    clearAllDirty,
    hasUnsavedChanges,
    getActivePrompt,
    anyDirty,
    requestLeaveConfirmation,
  } = useContext(UnsavedChangesContext);
  const promptTitle = prompt?.title;
  const promptDescription = prompt?.description;
  const promptConfirmLabel = prompt?.confirmLabel;

  useLayoutEffect(() => {
    const resolvedPrompt =
      promptTitle || promptDescription || promptConfirmLabel
        ? {
            title: promptTitle,
            description: promptDescription,
            confirmLabel: promptConfirmLabel,
          }
        : undefined;
    setDirty(sourceId, dirty, resolvedPrompt);
    return () => {
      setDirty(sourceId, false);
    };
  }, [dirty, promptConfirmLabel, promptDescription, promptTitle, setDirty, sourceId]);

  return useMemo(
    () => ({
      setDirty,
      clearAllDirty,
      hasUnsavedChanges,
      getActivePrompt,
      anyDirty,
      requestLeaveConfirmation,
    }),
    [
      anyDirty,
      clearAllDirty,
      getActivePrompt,
      hasUnsavedChanges,
      requestLeaveConfirmation,
      setDirty,
    ],
  );
}

export function useUnsavedChangesController() {
  return useContext(UnsavedChangesContext);
}
