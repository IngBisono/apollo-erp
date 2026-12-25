<?php

declare(strict_types=1);

namespace Apollo\Reservations\Interfaces;

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Reservations\Application\ReservationCalendar;
use Apollo\Reservations\Application\ReservationCommand;
use Apollo\Reservations\Application\ReservationConflict;
use Apollo\Reservations\Application\ReservationFieldInvalid;
use Apollo\Reservations\Application\ReservationNotFound;
use Apollo\Reservations\Application\ReservationRestoreCommand;
use Apollo\Reservations\Application\Reservations;
use Apollo\Reservations\Application\ReservationStatusCommand;
use Apollo\Reservations\Application\VoucherIssueCommand;
use Apollo\Reservations\Application\Vouchers;
use Apollo\Reservations\Domain\CalendarRange;
use Apollo\Reservations\Domain\ExcursionReservationInput;
use Apollo\Reservations\Domain\RateChoice;
use Apollo\Reservations\Domain\ReservationHeaderInput;
use Apollo\Reservations\Domain\ReservationRouteInput;
use Apollo\Reservations\Domain\ReservationSearch;
use Apollo\Reservations\Domain\ReservationStatus;
use Apollo\Reservations\Domain\ReservationText;
use Apollo\Reservations\Domain\SearchCriterion;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;
use JsonException;
use stdClass;
use Symfony\Component\HttpFoundation\Response;

final readonly class ReservationController
{
    private const MAX_BODY_BYTES = 131072;

    private const UUID_RULE = 'regex:/^'.ReservationText::UUID.'$/D';

    private const SINGLE_LINE = 'regex:/^[^\x00-\x1f\x7f-\x9f]+$/uD';

    private const MULTILINE = 'regex:/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]*$/uD';

    private const NONBLANK = 'regex:/[^\s\p{Z}\p{M}]/u';

    private const SEARCH_TEXT = ['string', 'max:'.ReservationSearch::MAX_LENGTH, self::SINGLE_LINE, self::NONBLANK];

    public function __construct(private Reservations $reservations, private ReservationCalendar $calendar, private Vouchers $vouchers) {}

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [
                'date_from'          => ['sometimes', 'required', 'string', 'date_format:Y-m-d', 'regex:/^(?!0000)/'],
                'date_to'            => ['sometimes', 'required', 'string', 'date_format:Y-m-d', 'regex:/^(?!0000)/'],
                'code'               => ['sometimes', 'required', 'string', 'max:32', self::SINGLE_LINE, self::NONBLANK],
                'holder'             => ['sometimes', 'required', 'string', 'max:160', self::SINGLE_LINE, self::NONBLANK],
                'agency_id'          => $this->idRules(),
                'type'               => ['sometimes', 'required', Rule::in(['transfer', 'excursion'])],
                'status'             => ['sometimes', 'required', Rule::enum(ReservationStatus::class)],
                'mode'               => ['sometimes', 'required', Rule::in(ReservationRouteInput::MODES)],
                'rate_status'        => ['sometimes', 'required', Rule::in(['authorized', 'pending'])],
                'search_by'          => ['filled', 'required_with:search,search_destination', Rule::enum(SearchCriterion::class)],
                'search'             => ['filled', 'required_with:search_by,search_destination', ...self::SEARCH_TEXT],
                'search_destination' => ['sometimes', 'required', ...self::SEARCH_TEXT],
                'page'               => $this->pageRules(),
            ]);
            foreach (['date_from', 'date_to'] as $key) {
                if (isset($params[$key]) && ! ReservationText::isDate($params[$key])) {
                    throw new InvalidArgumentException('Invalid business date filter.');
                }
            }
            if (isset($params['date_from'], $params['date_to']) && $params['date_from'] > $params['date_to']) {
                throw new InvalidArgumentException('Invalid date range.');
            }

            return $this->reservations->list($params, (int) ($params['page'] ?? 1), isset($params['search_by'])
                ? new ReservationSearch(SearchCriterion::from($params['search_by']), $params['search'], $params['search_destination'] ?? null)
                : null);
        });
    }

    public function calendar(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [
                'date_from' => ['required', 'string', 'date_format:Y-m-d'],
                'date_to'   => ['required', 'string', 'date_format:Y-m-d'],
            ]);

            return $this->calendar->summary(new CalendarRange($params['date_from'], $params['date_to']));
        });
    }

    public function calendarDay(Request $request, string $date): JsonResponse
    {
        return $this->respond(function () use ($request, $date): array {
            $params = $this->query($request, [
                'include_cancelled' => ['sometimes', 'required', 'in:true,false'],
                'page'              => $this->pageRules(),
            ]);
            if (! ReservationText::isDate($date)) {
                throw new InvalidArgumentException('Invalid business date.');
            }

            return $this->calendar->day($date, ($params['include_cancelled'] ?? 'false') === 'true', (int) ($params['page'] ?? 1));
        });
    }

    public function representatives(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $this->query($request, []);

            return ['data' => $this->reservations->representatives()];
        });
    }

    public function show(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->reservations->find($id)];
        });
    }

    public function operationalStatus(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->reservations->operationalStatus($id)];
        });
    }

    public function voucher(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->vouchers->preview($id)];
        });
    }

    public function issueVoucher(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->validate($this->jsonBody($request), [
                'operation_id'      => $this->idRules(required: true),
                'expected_revision' => ['required', 'integer:strict', 'between:1,2147483647'],
            ]);

            return ['data' => $this->vouchers->issue(new VoucherIssueCommand($id, $input['operation_id'], $input['expected_revision']))];
        });
    }

    public function downloadVoucher(Request $request, string $id, string $issue): Response
    {
        return $this->guard(function () use ($request, $id, $issue): Response {
            $this->query($request, []);
            ['filename' => $filename, 'pdf' => $pdf] = $this->vouchers->download($id, $issue);

            return response($pdf, 200, [
                'Content-Type'        => 'application/pdf',
                'Content-Disposition' => 'attachment; filename="'.$filename.'"',
            ]);
        });
    }

    public function history(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $params = $this->query($request, ['page' => $this->pageRules()]);

            return $this->reservations->history($id, (int) ($params['page'] ?? 1));
        });
    }

    public function suspend(Request $request, string $id): JsonResponse
    {
        return $this->changeStatus($request, $id, ReservationStatus::Suspended);
    }

    public function cancel(Request $request, string $id): JsonResponse
    {
        return $this->changeStatus($request, $id, ReservationStatus::Cancelled);
    }

    public function reactivate(Request $request, string $id): JsonResponse
    {
        return $this->saveReservation($request, $id, true);
    }

    public function restore(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $presence = ReservationRestoreCommand::requiresReason() ? ['required'] : ['sometimes', 'nullable'];
            $input = $this->validate($this->jsonBody($request), [
                'operation_id'      => $this->idRules(required: true),
                'expected_revision' => ['required', 'integer:strict', 'between:1,2147483646'],
                'source_revision'   => ['required', 'integer:strict', 'between:1,2147483646'],
                'reason'            => [...$presence, 'string', 'max:500', self::MULTILINE, self::NONBLANK],
            ]);

            return ['data' => $this->reservations->restore(new ReservationRestoreCommand(
                $id,
                $input['operation_id'],
                $input['expected_revision'],
                $input['source_revision'],
                $input['reason'] ?? null,
            ))];
        });
    }

    public function change(Request $request, ?string $id = null): JsonResponse
    {
        return $this->saveReservation($request, $id, false);
    }

    private function changeStatus(Request $request, string $id, ReservationStatus $target): JsonResponse
    {
        return $this->respond(function () use ($request, $id, $target): array {
            $presence = $target === ReservationStatus::Cancelled ? ['required'] : ['sometimes', 'nullable'];
            $input = $this->validate($this->jsonBody($request), [
                'operation_id'      => $this->idRules(required: true),
                'expected_revision' => ['required', 'integer:strict', 'between:1,2147483646'],
                'reason'            => [...$presence, 'string', 'max:500', self::MULTILINE, self::NONBLANK],
            ]);

            return ['data' => $this->reservations->changeStatus(new ReservationStatusCommand(
                $id,
                $input['operation_id'],
                $input['expected_revision'],
                $target,
                $input['reason'] ?? null,
            ))];
        });
    }

    private function saveReservation(Request $request, ?string $id, bool $reactivate): JsonResponse
    {
        return $this->respond(function () use ($request, $id, $reactivate): array {
            $creating = $id === null;
            $raw = $this->jsonBody($request);
            $source = $raw['source'] ?? null;
            if (! is_string($source) || ! in_array($source, ReservationHeaderInput::SOURCES, true)) {
                throw new InvalidArgumentException('Invalid reservation source.');
            }

            $implicitTransfer = ! array_key_exists('type', $raw);
            $type = $implicitTransfer ? 'transfer' : $raw['type'];
            if (! in_array($type, ['transfer', 'excursion'], true)) {
                throw new ReservationFieldInvalid('type');
            }
            $rules = $this->headerRules($creating, $source) + [
                'type' => ['sometimes', 'required', Rule::in(['transfer', 'excursion'])],
            ];
            $rules += $type === 'transfer'
                ? ['routes' => ['required', 'array', 'list', 'max:'.ReservationCommand::MAX_ROUTES]]
                : ['excursion' => ['required']];
            $hasAgencyReference = array_key_exists('agency_reference', $raw);
            $input = $this->validate($raw, $rules);

            $header = new ReservationHeaderInput(
                $input['holder_name'],
                $input['email'] ?? null,
                $input['phone'] ?? null,
                $input['adults'],
                $input['children'],
                $input['infants'],
                $input['members'] ?? [],
                $input['language'] ?? null,
                $input['public_notes'] ?? null,
                $input['internal_notes'] ?? null,
                $source,
                $input['agency_id'] ?? null,
                $input['contact_id'] ?? null,
                $input['agency_reference'] ?? null,
                $hasAgencyReference,
                $input['representative_user_id'] ?? null,
            );
            $operation = $input['operation_id'];

            return ['data' => $this->reservations->apply(new ReservationCommand(
                $id ?? $operation,
                $operation,
                $input['expected_revision'],
                $header,
                $type === 'transfer' ? $this->parseRoutes($raw['routes'], $creating) : [],
                $type === 'excursion' ? $this->parseExcursion($raw['excursion'], $creating) : null,
                $implicitTransfer,
                $reactivate,
            ))];
        });
    }

    /** @return array<string, mixed> */
    private function headerRules(bool $creating, string $source): array
    {
        $req = $creating ? ['sometimes', 'nullable'] : ['present', 'nullable'];
        $rules = [
            'operation_id'      => $this->idRules(required: true),
            'expected_revision' => ['required', 'integer:strict', $creating ? 'in:0' : 'between:1,2147483646'],
            'holder_name'       => ['required', 'string', 'max:160', self::SINGLE_LINE, self::NONBLANK],
            'email'             => [...$req, 'string', 'email:rfc', 'max:254'],
            'phone'             => [...$req, 'string', 'regex:'.ReservationText::PHONE_PATTERN],
            'adults'            => ['required', 'integer:strict', 'between:0,999'],
            'children'          => ['required', 'integer:strict', 'between:0,999'],
            'infants'           => ['required', 'integer:strict', 'between:0,999'],
            'members'           => [$creating ? 'sometimes' : 'present', 'array', 'list', 'max:200'],
            'members.*'         => ['required', 'string', 'max:160', self::SINGLE_LINE, self::NONBLANK],
            'language'          => [...$req, 'string', 'regex:'.ReservationText::LANGUAGE_PATTERN],
            'public_notes'      => [...$req, 'string', 'max:2000', self::MULTILINE],
            'internal_notes'    => [...$req, 'string', 'max:2000', self::MULTILINE],
            'source'            => ['required', Rule::in(ReservationHeaderInput::SOURCES)],
        ];

        if ($source === 'agency') {
            $rules += [
                'agency_id'        => $this->idRules(required: true),
                'contact_id'       => [...$req, 'string', self::UUID_RULE],
                'agency_reference' => ['sometimes', 'nullable', 'string', 'max:120', self::SINGLE_LINE, self::NONBLANK],
            ];
        } elseif ($source === 'representative') {
            $rules['representative_user_id'] = ['required', 'integer:strict', 'between:1,2147483647'];
        }

        return $rules;
    }

    /** @param list<mixed> $routes @return list<ReservationRouteInput> */
    private function parseRoutes(array $routes, bool $creating): array
    {
        return array_map(function (mixed $routeRaw) use ($creating): ReservationRouteInput {
            if (! $routeRaw instanceof stdClass || ! ($routeRaw->rate ?? null) instanceof stdClass) {
                throw new InvalidArgumentException('Each route requires an explicit rate choice.');
            }
            $input = $this->validateRoute((array) $routeRaw, $creating);

            return new ReservationRouteInput(
                $input['origin_id'],
                $input['destination_id'],
                ReservationText::parseInstant($input['scheduled_at']),
                $input['mode'],
                $input['flight'] ?? null,
                $this->parseRateChoice((array) $routeRaw->rate, $creating),
                $input['id'] ?? null,
                $input['lead_name'] ?? null,
                $input['adults'] ?? null,
                $input['children'] ?? null,
                $input['infants'] ?? null,
                isset($input['flight_departure_at']) ? ReservationText::parseInstant($input['flight_departure_at']) : null,
                array_key_exists('flight_departure_at', $input),
            );
        }, $routes);
    }

    private function parseExcursion(mixed $raw, bool $creating): ExcursionReservationInput
    {
        if (! $raw instanceof stdClass || ! ($raw->pickup ?? null) instanceof stdClass || ! ($raw->rate ?? null) instanceof stdClass) {
            throw new ReservationFieldInvalid('excursion');
        }
        $input = $this->validate((array) $raw, [
            'excursion_id' => $this->idRules(required: true),
            'service_date' => ['required', 'string', 'date_format:Y-m-d', 'regex:/^(?!0000)/'],
            'shift_id'     => $this->idRules(required: true),
            'lodging_id'   => ['sometimes', 'nullable', 'string', self::UUID_RULE],
            'supplier_id'  => ['sometimes', 'nullable', 'string', self::UUID_RULE],
            'details'      => ['sometimes', 'nullable', 'string', 'max:2000', self::MULTILINE],
            'pickup'       => ['required'],
            'rate'         => ['required'],
        ]);
        $pickup = $this->validate((array) $raw->pickup, [
            'time'     => ['present', 'nullable', 'string', 'regex:'.ExcursionReservationInput::TIME_PATTERN],
            'location' => ['present', 'nullable', 'string', 'max:200', self::SINGLE_LINE, self::NONBLANK],
        ]);

        return new ExcursionReservationInput(
            $input['excursion_id'],
            $input['service_date'],
            $input['shift_id'],
            $input['lodging_id'] ?? null,
            $input['supplier_id'] ?? null,
            property_exists($raw, 'supplier_id'),
            $pickup['time'],
            $pickup['location'],
            $input['details'] ?? null,
            $this->parseRateChoice((array) $raw->rate, $creating, true),
        );
    }

    /** @param array<string, mixed> $routeInput @return array<string, mixed> */
    private function validateRoute(array $routeInput, bool $creating): array
    {
        $nullable = [$creating ? 'sometimes' : 'present', 'nullable'];

        return $this->validate($routeInput, [
            'origin_id'      => $this->idRules(required: true),
            'destination_id' => $this->idRules(required: true),
            'scheduled_at'   => ['required', 'string', 'max:64'],
            'mode'           => ['required', Rule::in(ReservationRouteInput::MODES)],
            ...($creating ? [] : ['id' => $this->idRules()]),
            'lead_name' => [...$nullable, 'string', 'max:160', self::SINGLE_LINE, self::NONBLANK],
            'adults'    => [...$nullable, 'integer:strict', 'between:0,999'],
            'children'  => [...$nullable, 'integer:strict', 'between:0,999'],
            'infants'   => [...$nullable, 'integer:strict', 'between:0,999'],
            'flight'    => [...$nullable, 'string', 'max:20', self::SINGLE_LINE, self::NONBLANK],
            // Optional even when editing: clients written before this field do not send it.
            'flight_departure_at' => ['sometimes', 'nullable', 'string', 'max:64'],
            'rate'                => ['required'],
        ]);
    }

    /** @param array<string, mixed> $rate */
    private function parseRateChoice(array $rate, bool $creating, bool $withUnits = false): RateChoice
    {
        $choice = $rate['choice'] ?? null;
        if (! is_string($choice) || ! in_array($choice, RateChoice::CHOICES, true)) {
            throw new InvalidArgumentException('Invalid rate choice.');
        }
        if ($choice === 'keep') {
            if ($creating) {
                throw new InvalidArgumentException('Keep choice is not valid on creation.');
            }
            $this->validate($rate, ['choice' => ['required', 'in:keep']]);

            return RateChoice::keep();
        }
        if ($choice === 'pending') {
            $this->validate($rate, ['choice' => ['required', 'in:pending']]);

            return RateChoice::pending();
        }

        $validated = $this->validate($rate, [
            'choice'   => ['required', 'in:authorized'],
            'id'       => $this->idRules(required: true),
            'revision' => ['required', 'integer:strict', 'between:1,2147483647'],
            ...($withUnits ? ['units' => ['sometimes', 'required', 'integer:strict', 'between:1,'.RateChoice::MAX_UNITS]] : []),
        ]);

        return RateChoice::authorized($validated['id'], $validated['revision'], $validated['units'] ?? null);
    }

    /** @return array<string, mixed> */
    private function jsonBody(Request $request): array
    {
        if ($request->query() !== [] || ! $request->isJson() || strlen($request->getContent()) > self::MAX_BODY_BYTES) {
            throw new InvalidArgumentException('A JSON command is required.');
        }
        $body = json_decode($request->getContent(), false, 16, JSON_THROW_ON_ERROR);
        if (! $body instanceof stdClass) {
            throw new InvalidArgumentException('Invalid command body.');
        }

        return (array) $body;
    }

    /** @param array<string, mixed> $rules @return array<string, mixed> */
    private function query(Request $request, array $rules): array
    {
        if ($request->getContent() !== '') {
            throw new InvalidArgumentException('A read request cannot contain a body.');
        }

        return $this->validate($request->query(), $rules);
    }

    /** @param array<string, mixed> $input @param array<string, mixed> $rules @return array<string, mixed> */
    private function validate(array $input, array $rules): array
    {
        $topLevel = array_filter($rules, static fn ($_, string $key): bool => ! str_contains($key, '.'), ARRAY_FILTER_USE_BOTH);
        if (array_diff_key($input, $topLevel) !== []) {
            throw new InvalidArgumentException('Unknown fields.');
        }

        return Validator::make($input, $rules)->validate();
    }

    /** @return list<string> */
    private function pageRules(): array
    {
        return ['sometimes', 'required', 'string', 'regex:/^[1-9][0-9]{0,3}$/D', 'numeric', 'max:'.Reservations::MAX_PAGE];
    }

    /** @return list<string> */
    private function idRules(bool $required = false): array
    {
        return $required
            ? ['required', 'string', self::UUID_RULE]
            : ['sometimes', 'required', 'string', self::UUID_RULE];
    }

    private function respond(callable $operation): JsonResponse
    {
        return $this->guard(fn (): JsonResponse => response()->json($operation()));
    }

    /**
     * @template T of Response
     *
     * @param  callable(): T  $operation
     * @return T|JsonResponse
     */
    private function guard(callable $operation): Response
    {
        try {
            return $operation();
        } catch (AccessDenied) {
            return response()->json(['error' => ['code' => 'access_denied']], 403);
        } catch (ReservationNotFound) {
            return response()->json(['error' => ['code' => 'not_found']], 404);
        } catch (ReservationConflict $conflict) {
            return response()->json(['error' => ['code' => $conflict->errorCode]], 409);
        } catch (ReservationFieldInvalid $invalid) {
            return response()->json(['error' => ['code' => 'validation_failed', 'field' => $invalid->field]], 422);
        } catch (InvalidArgumentException|JsonException|ValidationException) {
            return response()->json(['error' => ['code' => 'validation_failed']], 422);
        }
    }
}
