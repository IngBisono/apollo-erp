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

export type UnsavedLeavePrompt = {
  title?: string;
  description?: string;
  confirmLabel?: string;
};

type UnsavedChangesContextValue = {
  setDirty: (sourceId: string, dirty: boolean, prompt?: UnsavedLeavePrompt) => void;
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

  const hasUnsavedChanges = useCallback(() => dirtySourcesRef.current.size > 0, []);

  const requestLeaveConfirmation = useCallback((onConfirmLeave: () => void) => {
    if (dirtySourcesRef.current.size === 0) {
      onConfirmLeave();
      return;
    }
    let chosenPrompt: UnsavedLeavePrompt | undefined;
    for (const prompt of dirtySourcesRef.current.values()) {
      if (prompt) {
        chosenPrompt = prompt;
        break;
      }
    }
    setActivePrompt(chosenPrompt);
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
        title={activePrompt?.title ?? es.patterns.unsavedChanges.title}
        description={activePrompt?.description ?? es.patterns.unsavedChanges.description}
        confirmLabel={activePrompt?.confirmLabel ?? es.patterns.unsavedChanges.confirmLeave}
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

export function useUnsavedChangesRegistry(
  sourceId: string,
  dirty: boolean,
  prompt?: UnsavedLeavePrompt,
) {
  const ctx = useContext(UnsavedChangesContext);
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
    ctx.setDirty(sourceId, dirty, resolvedPrompt);
    return () => {
      ctx.setDirty(sourceId, false);
    };
  }, [ctx, dirty, promptConfirmLabel, promptDescription, promptTitle, sourceId]);

  return ctx;
}

export function useUnsavedChangesController() {
  return useContext(UnsavedChangesContext);
}
