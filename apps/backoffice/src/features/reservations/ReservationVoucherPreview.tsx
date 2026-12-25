import { PlaneLanding, PlaneTakeoff } from "lucide-react";
import { type ReactNode, useId } from "react";
import type { ReservationVoucher, ReservationVoucherRoute } from "../../api/reservations-api";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { formatTransferModeLabel } from "../catalog/rates-helpers";
import { ReservationStatusBadge } from "./ReservationStatusBadge";
import { formatFlightDeparture, reservationRouteScheduleLabel } from "./reservation-helpers";
import { formatSantoDomingoDateTime } from "./santo-domingo-time";

const copy = es.reservations.voucher;
const languageNames = new Intl.DisplayNames(["es"], { type: "language" });

function languageName(code: string) {
  const name = languageNames.of(code) ?? code;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/**
 * Pure client-facing voucher presentation strictly powered by `ReservationVoucher`
 * (`GET /reservations/{id}/voucher`), with the same data as the PDF, which has no accessibility
 * tags. Never accepts internal notes, totals, pricing or suppliers.
 */
export function ReservationVoucherPreview({
  voucher,
  logo,
}: {
  voucher: ReservationVoucher;
  /** Address of the image, only for the preview of the settings. */
  logo?: string;
}) {
  const headingId = useId();
  const { company } = voucher;
  return (
    <article className="editor voucher-card print-voucher-only" aria-labelledby={headingId}>
      {voucher.status !== "active" && (
        <p className="voucher-invalid" role="note">
          <ReservationStatusBadge status={voucher.status} /> {copy.invalid}
        </p>
      )}
      <address className="voucher-company">
        {logo && <img src={logo} alt="" />}
        <strong>{company.trade_name}</strong>
        <span>{company.legal_name}</span>
        <span>{copy.taxId(company.tax_id)}</span>
      </address>
      <div className="voucher-header">
        <div>
          <p className="eyebrow">{copy.titles[voucher.type]}</p>
          <h2 id={headingId}>{voucher.code}</h2>
        </div>
        <div className="voucher-issuer">
          <span>{copy.createdBy(voucher.created_by_name ?? copy.empty)}</span>
          <span>{formatSantoDomingoDateTime(voucher.created_at)}</span>
          <span className="help">{es.reservations.detail.revisionLabel(voucher.revision)}</span>
        </div>
      </div>

      {voucher.type === "excursion" ? (
        <>
          <p className="voucher-band">{voucher.excursion.excursion_name}</p>
          <Section title={copy.pickup}>
            <Fields
              rows={[
                [copy.date, formatCalendarDate(voucher.excursion.service_date)],
                [
                  copy.schedule,
                  voucher.excursion.pickup.time ??
                    `${voucher.excursion.shift_name} · ${voucher.excursion.shift_time}`,
                ],
                [copy.pickupLocation, voucher.excursion.pickup.location],
                [copy.zone, voucher.excursion.pickup.zone_name],
                ...(voucher.excursion.pickup.instructions
                  ? ([[copy.pickupInstructions, voucher.excursion.pickup.instructions]] as const)
                  : []),
              ]}
            />
          </Section>
          <Customer voucher={voucher} />
          <Section title={copy.seller}>
            <Fields
              rows={[
                [copy.representative, voucher.excursion.seller.representative_name],
                [copy.ticketNumber, voucher.excursion.seller.ticket_number],
              ]}
            />
          </Section>
        </>
      ) : (
        <>
          <Customer voucher={voucher} />
          <Section title={copy.routes(voucher.routes.length)}>
            <ol className="voucher-routes">
              {voucher.routes.map((route, index) => (
                // The voucher has no route identifiers and its order never changes while shown.
                // biome-ignore lint/suspicious/noArrayIndexKey: static external projection
                <li key={index} className="voucher-route-card">
                  <RouteCard route={route} position={index + 1} />
                </li>
              ))}
            </ol>
          </Section>
        </>
      )}

      <Section title={copy.guidance}>
        {voucher.instructions.map((line, index) => (
          // Two instructions may share the same text, and their order never changes while shown.
          // biome-ignore lint/suspicious/noArrayIndexKey: static external projection
          <p key={index}>{line}</p>
        ))}
      </Section>
      {voucher.public_notes?.trim() && (
        <Section title={copy.notes}>
          <p className="voucher-notes">{voucher.public_notes}</p>
        </Section>
      )}
      <p className="voucher-footer">
        {[company.address, company.phone, company.email, company.website]
          .filter(Boolean)
          .join(" · ")}
      </p>
    </article>
  );
}

function Customer({ voucher }: { voucher: ReservationVoucher }) {
  return (
    <Section title={copy.customer}>
      <Fields
        rows={[
          [copy.holder, voucher.holder_name],
          [copy.phone, voucher.holder_phone],
          [copy.email, voucher.holder_email],
          [
            copy.passengers,
            copy.passengersSummary(voucher.adults, voucher.children, voucher.infants),
          ],
          [copy.languages, voucher.language && languageName(voucher.language)],
          [copy.members, voucher.members.join(", ")],
          [copy.bookedThrough, voucher.agency_name],
          [copy.referenceLabel, voucher.agency_reference],
        ]}
      />
    </Section>
  );
}

function RouteCard({ route, position }: { route: ReservationVoucherRoute; position: number }) {
  const place = (end: "origin" | "destination") => (
    <div>
      <p className="state-title">
        {route[`${end}_name`] ?? es.catalog.rates.directoryUnavailableName}
      </p>
      <p className="help">
        <span className="sr-only">{copy.zone}: </span>
        {route[`${end}_zone_name`] ?? copy.empty}
      </p>
    </div>
  );
  const Icon = { arrival: PlaneLanding, departure: PlaneTakeoff, interport: null, local: null }[
    route.kind
  ];
  return (
    <>
      <div className="voucher-badges">
        <strong>{position}</strong>
        <span className="badge">
          {Icon && <Icon aria-hidden="true" />}
          {es.reservations.routes.kinds[route.kind]}
        </span>
        <span className="badge">{formatTransferModeLabel(route.mode)}</span>
      </div>
      <div className="voucher-places">
        {place("origin")}
        <span aria-hidden="true">→</span>
        {place("destination")}
      </div>
      <Fields
        rows={[
          [
            reservationRouteScheduleLabel(route.kind),
            formatSantoDomingoDateTime(route.scheduled_at),
          ],
          ...(route.kind === "departure"
            ? ([[copy.flightDeparture, formatFlightDeparture(route.flight_departure_at)]] as const)
            : []),
          [copy.flightLabel, route.flight],
          ...(route.lead_name ? ([[copy.lead, route.lead_name]] as const) : []),
          ...(route.passengers
            ? ([
                [
                  copy.passengers,
                  copy.passengersSummary(
                    route.passengers.adults,
                    route.passengers.children,
                    route.passengers.infants,
                  ),
                ],
              ] as const)
            : []),
        ]}
      />
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="voucher-block">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Fields({ rows }: { rows: readonly (readonly [string, string | null | undefined])[] }) {
  return (
    <dl className="voucher-details">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value || copy.empty}</dd>
        </div>
      ))}
    </dl>
  );
}
