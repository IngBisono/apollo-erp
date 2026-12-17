import { AlertTriangle, Link2, Search } from "lucide-react";
import { useState } from "react";
import type { FieldErrors, FieldValues, Path, UseFormRegister } from "react-hook-form";
import type { PartyPartnerStatus } from "../../api/parties-api";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { UncertainOperationBanner } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { isUncertainWriteOutcome, useIdempotentCommand } from "../../lib/idempotency";
import { isPartyDuplicateError } from "../../lib/server-errors";
import {
  describePartnerStatusExplanation,
  EMAIL_REGEX,
  PHONE_REGEX,
  TAX_ID_REGEX,
} from "./parties-helpers";

export type PartyCanonicalFormShape = {
  name: string;
  tax_id?: string;
  email: string;
  phone: string;
};

/**
 * Resolves a profile response by fetching the canonical read projection immediately
 * after a write. If the follow-up GET fails transiently, falls back cleanly without
 * signaling an uncertain write retry.
 */
export async function hydrateWrittenParty<
  TProfile extends { id: string; partner_id: number; active: boolean; revision: number },
  TRead extends TProfile & {
    name: string | null;
    email: string | null;
    phone: string | null;
    partner_version: string | null;
    partner_status: PartyPartnerStatus;
    available: boolean;
  },
>(
  profile: TProfile,
  fetchRead: (id: string) => Promise<TRead>,
  fallbackRead: () => TRead,
): Promise<{ record: TRead; refreshFailed: boolean }> {
  try {
    const record = await fetchRead(profile.id);
    return { record, refreshFailed: false };
  } catch {
    return { record: fallbackRead(), refreshFailed: true };
  }
}

export function PartyDuplicateBanner<TExtraPayload extends Record<string, unknown>, TResult>({
  partnerId,
  typedName,
  linkPayload,
  validateBeforeLink,
  onExecuteLink,
  onLinkedSuccess,
  onSearchExisting,
}: {
  partnerId: number | null;
  typedName: string;
  linkPayload: TExtraPayload;
  validateBeforeLink?: () => string | null;
  onExecuteLink: (
    payload: { partnerId: number; extra: TExtraPayload },
    operationId: string,
  ) => Promise<TResult>;
  onLinkedSuccess: (result: TResult) => void;
  onSearchExisting: (suggestedNameQuery: string) => void;
}) {
  const [alreadyInList, setAlreadyInList] = useState(false);
  const [linkError, setLinkError] = useState("");

  const linkCommand = useIdempotentCommand<{ partnerId: number; extra: TExtraPayload }, TResult>(
    onExecuteLink,
  );

  if (partnerId === null) {
    return null;
  }

  async function handleUseExisting() {
    if (partnerId === null) return;
    setLinkError("");
    if (validateBeforeLink) {
      const validationMessage = validateBeforeLink();
      if (validationMessage) {
        setLinkError(validationMessage);
        return;
      }
    }
    try {
      const outcome = await linkCommand.submit({ partnerId, extra: linkPayload });
      if (outcome.status === "succeeded") {
        onLinkedSuccess(outcome.result);
      }
    } catch (error) {
      if (isPartyDuplicateError(error)) {
        setAlreadyInList(true);
        return;
      }
      if (
        !linkCommand.isUncertainFor({ partnerId, extra: linkPayload }) ||
        !isUncertainWriteOutcome(error)
      ) {
        setLinkError(error instanceof Error ? error.message : es.catalog.errors.unknownFailure);
      }
    }
  }

  async function handleRetryUncertain() {
    setLinkError("");
    try {
      const outcome = await linkCommand.retryOriginal();
      if (outcome && outcome.status === "succeeded") {
        onLinkedSuccess(outcome.result);
      }
    } catch (error) {
      if (isPartyDuplicateError(error)) {
        setAlreadyInList(true);
        return;
      }
      if (!isUncertainWriteOutcome(error)) {
        setLinkError(error instanceof Error ? error.message : es.catalog.errors.unknownFailure);
      }
    }
  }

  if (alreadyInList) {
    return (
      <div className="conflict-banner" role="alert">
        <div className="conflict-banner-body">
          <AlertTriangle aria-hidden="true" />
          <div>
            <p className="state-title">{es.catalog.parties.duplicateAlreadyInListTitle}</p>
            <p>{es.catalog.parties.duplicateAlreadyInListDescription}</p>
          </div>
        </div>
        <div className="actions">
          <Button variant="primary" onClick={() => onSearchExisting(typedName.trim())}>
            <Search aria-hidden="true" />
            {es.catalog.actions.searchInList}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      {linkCommand.uncertain && (
        <UncertainOperationBanner
          blockedByEdit={linkCommand.blockedByUncertain}
          pending={linkCommand.pending}
          onRetryOriginal={() => void handleRetryUncertain()}
          onDiscard={linkCommand.discardUncertain}
        />
      )}
      {linkError && (
        <p className="error" role="alert">
          {linkError}
        </p>
      )}
      <div className="conflict-banner" role="alert">
        <div className="conflict-banner-body">
          <AlertTriangle aria-hidden="true" />
          <div>
            <p className="state-title">{es.catalog.parties.duplicateTitle}</p>
            <p>{es.catalog.parties.duplicateDescription}</p>
          </div>
        </div>
        <div className="actions">
          <Button
            variant="primary"
            disabled={linkCommand.pending}
            onClick={() => void handleUseExisting()}
          >
            <Link2 aria-hidden="true" />
            {es.catalog.actions.useExistingPartner}
          </Button>
        </div>
      </div>
    </>
  );
}

export function PartyEditDuplicateNotice({
  visible,
  includeTaxId = true,
}: {
  visible: boolean;
  includeTaxId?: boolean;
}) {
  if (!visible) return null;
  return (
    <div className="conflict-banner" role="alert">
      <div className="conflict-banner-body">
        <AlertTriangle aria-hidden="true" />
        <div>
          <p className="state-title">
            {includeTaxId
              ? es.catalog.parties.editDuplicateTitle
              : es.catalog.parties.editDuplicateTitleWithoutTaxId}
          </p>
          <p>
            {includeTaxId
              ? es.catalog.parties.editDuplicateDescription
              : es.catalog.parties.editDuplicateDescriptionWithoutTaxId}
          </p>
        </div>
      </div>
    </div>
  );
}

export function PartyPartnerStatusNotice({ status }: { status: PartyPartnerStatus }) {
  const details = describePartnerStatusExplanation(status);
  if (!details) return null;
  return (
    <p className="status lab-notice" role="status">
      <strong>{details.badge}:</strong> {details.explanation}
    </p>
  );
}

export function PartyCanonicalFields<TFieldValues extends FieldValues & PartyCanonicalFormShape>({
  register,
  errors,
  includeTaxId,
  disabled = false,
}: {
  register: UseFormRegister<TFieldValues>;
  errors: FieldErrors<TFieldValues>;
  includeTaxId: boolean;
  disabled?: boolean;
}) {
  return (
    <>
      <div>
        <FormField
          label={es.catalog.parties.nameLabel}
          hint={es.catalog.parties.nameHint}
          error={typeof errors.name?.message === "string" ? errors.name.message : undefined}
          maxLength={160}
          disabled={disabled}
          {...register("name" as Path<TFieldValues>, {
            validate: (val) =>
              typeof val === "string" && /\S/.test(val) ? true : es.catalog.parties.nameRequired,
          })}
        />
      </div>

      {includeTaxId && (
        <div>
          <FormField
            label={es.catalog.parties.taxIdLabel}
            hint={es.catalog.parties.taxIdHint}
            error={typeof errors.tax_id?.message === "string" ? errors.tax_id.message : undefined}
            maxLength={40}
            disabled={disabled}
            {...register("tax_id" as Path<TFieldValues>, {
              validate: (val) => {
                if (typeof val !== "string" || !val.trim()) return true;
                return TAX_ID_REGEX.test(val.trim()) || es.catalog.parties.taxIdInvalid;
              },
            })}
          />
        </div>
      )}

      <div>
        <FormField
          type="email"
          label={es.catalog.parties.emailLabel}
          hint={es.catalog.parties.emailHint}
          error={typeof errors.email?.message === "string" ? errors.email.message : undefined}
          maxLength={254}
          disabled={disabled}
          {...register("email" as Path<TFieldValues>, {
            validate: (val) => {
              if (typeof val !== "string" || !val.trim()) return true;
              return EMAIL_REGEX.test(val.trim()) || es.catalog.parties.emailInvalid;
            },
          })}
        />
      </div>

      <div>
        <FormField
          type="tel"
          label={es.catalog.parties.phoneLabel}
          hint={es.catalog.parties.phoneHint}
          error={typeof errors.phone?.message === "string" ? errors.phone.message : undefined}
          maxLength={40}
          disabled={disabled}
          {...register("phone" as Path<TFieldValues>, {
            validate: (val) => {
              if (typeof val !== "string" || !val.trim()) return true;
              return PHONE_REGEX.test(val.trim()) || es.catalog.parties.phoneInvalid;
            },
          })}
        />
      </div>
    </>
  );
}

export function PartyIdentityCell({ name, taxId }: { name: string | null; taxId?: string | null }) {
  return (
    <div className="place-name-cell">
      <span>{name ?? es.catalog.parties.emptyText}</span>
      {taxId && <span className="help">{`${es.catalog.parties.taxIdLabel}: ${taxId}`}</span>}
    </div>
  );
}

export function PartyContactCell({ email, phone }: { email: string | null; phone: string | null }) {
  if (!email && !phone) {
    return <span className="muted">{es.catalog.parties.emptyText}</span>;
  }
  return (
    <div className="place-name-cell">
      {email && <span>{email}</span>}
      {phone && <span className="help">{phone}</span>}
    </div>
  );
}

export function PartyStatusBadges({
  active,
  activeLabel,
  inactiveLabel,
  partnerStatus,
  available,
}: {
  active: boolean;
  activeLabel: string;
  inactiveLabel: string;
  partnerStatus: PartyPartnerStatus;
  available: boolean;
}) {
  const partnerInfo = describePartnerStatusExplanation(partnerStatus);
  return (
    <div className="place-zone-cell">
      <span className={active ? "badge badge-active" : "badge badge-inactive"}>
        {active ? activeLabel : inactiveLabel}
      </span>
      {partnerInfo && (
        <>
          <span className="badge badge-inactive">{partnerInfo.badge}</span>
          <span className="help">{partnerInfo.explanation}</span>
        </>
      )}
      {active && !partnerInfo && !available && (
        <span className="badge badge-inactive">{es.catalog.parties.unavailableBadge}</span>
      )}
    </div>
  );
}
