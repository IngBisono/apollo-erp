import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { es } from "../i18n/es";
import { ApiRequestError } from "../lib/server-errors";
import { Button } from "./Button";
import { FormField } from "./FormField";
import { RevisionConflictBanner } from "./RevisionConflictBanner";
import {
  FormErrorSummary,
  UncertainOperationBanner,
  useServerValidatedForm,
} from "./ValidatedForm";

type DemoFormValues = {
  code: string;
  name: string;
};

function ServerValidationDemo({ mode }: { mode: "validation" | "conflict" | "uncertain" }) {
  const [revision, setRevision] = useState(2);
  const [outcome, setOutcome] = useState("");
  const [failNextAsUncertain, setFailNextAsUncertain] = useState(mode === "uncertain");
  const allowedFields = new Set<keyof DemoFormValues>(["code", "name"]);

  const {
    form: {
      register,
      formState: { errors },
      setValue,
    },
    onSubmit,
    pending,
    uncertain,
    blockedByUncertain,
    retryOriginal,
    discardUncertain,
    rootErrors,
    conflict,
    dismissConflict,
  } = useServerValidatedForm<DemoFormValues>({
    defaultValues: {
      code: mode === "validation" ? "?" : "TRF-01",
      name:
        mode === "validation"
          ? "A"
          : mode === "uncertain"
            ? "Traslado Aeropuerto — Bávaro"
            : "Traslado Aeropuerto — Bávaro",
    },
    allowedFields,
    expectedRevision: revision,
    onSubmitCommand: async (values, operationId) => {
      if (failNextAsUncertain) {
        setFailNextAsUncertain(false);
        throw new ApiRequestError(503, "service_unavailable", "Sin respuesta del servidor.", {
          uncertain: true,
        });
      }
      if (mode === "conflict" && revision === 2) {
        throw new ApiRequestError(409, "conflict", es.patterns.conflict.description, {
          currentRevision: 3,
          uncertain: false,
        });
      }
      if (values.code.trim() === "?" || values.name.trim().length < 3) {
        throw new ApiRequestError(422, "validation_failed", es.patterns.form.validationSummary, {
          fieldErrors: {
            ...(values.code.trim() === "?"
              ? { code: "El código debe usar entre 2 y 12 letras o números." }
              : {}),
            ...(values.name.trim().length < 3
              ? { name: "El nombre debe tener al menos 3 caracteres." }
              : {}),
          },
          uncertain: false,
        });
      }
      setOutcome(`Guardado correcto (revisión ${revision}, operación ${operationId.slice(0, 8)}).`);
      return { revision };
    },
  });

  return (
    <section className="editor" aria-label="Formulario con validación del servidor">
      <h2>
        {mode === "conflict"
          ? "Edición con control de revisión"
          : mode === "uncertain"
            ? "Edición con protección ante resultado incierto"
            : "Edición con validación"}
      </h2>
      {uncertain && (
        <UncertainOperationBanner
          blockedByEdit={blockedByUncertain}
          pending={pending}
          onRetryOriginal={() => void retryOriginal()}
          onDiscard={discardUncertain}
        />
      )}
      {conflict && (
        <RevisionConflictBanner
          expectedRevision={conflict.expectedRevision}
          currentRevision={conflict.currentRevision}
          focusOnMount={false}
          onReloadLatest={() => {
            setRevision(conflict.currentRevision ?? 3);
            setValue("name", "Traslado Aeropuerto — Bávaro (revisado)");
            dismissConflict();
            setOutcome("Se actualizó la revisión de referencia conservando el borrador.");
          }}
          onDismiss={dismissConflict}
        />
      )}
      <FormErrorSummary errors={rootErrors} />
      <form onSubmit={onSubmit} noValidate>
        <fieldset disabled={pending}>
          <legend className="sr-only">Datos de ejemplo</legend>
          <FormField
            label="Código"
            hint="Entre 2 y 12 caracteres alfanuméricos."
            error={errors.code?.message}
            {...register("code")}
          />
          <FormField
            label="Nombre"
            hint="Mínimo 3 caracteres."
            error={errors.name?.message}
            {...register("name")}
          />
          <div className="actions">
            <Button type="submit" variant="primary" pending={pending} pendingLabel="Guardando…">
              Guardar cambios
            </Button>
          </div>
        </fieldset>
      </form>
      {outcome && (
        <p className="help" role="status">
          {outcome}
        </p>
      )}
    </section>
  );
}

const meta = {
  id: "apollo-form",
  title: "Patrones/Formulario con validación del servidor",
  component: ServerValidationDemo,
  args: { mode: "validation" },
} satisfies Meta<typeof ServerValidationDemo>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ServerValidation: Story = {
  args: { mode: "validation" },
};

export const Conflict409PreservesInput: Story = {
  args: { mode: "conflict" },
};

export const UncertainOutcomeGuard: Story = {
  args: { mode: "uncertain" },
};
