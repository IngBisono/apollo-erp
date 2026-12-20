<?php

declare(strict_types=1);

namespace Apollo\Excursions\Interfaces;

use Apollo\Excursions\Application\ExcursionCommand;
use Apollo\Excursions\Application\Excursions;
use Apollo\Excursions\Application\PickupCommand;
use Apollo\Excursions\Domain\ExcursionConflict;
use Apollo\Excursions\Domain\ExcursionInput;
use Apollo\Excursions\Domain\ExcursionNotFound;
use Apollo\Excursions\Domain\ExcursionText;
use Apollo\Excursions\Domain\PickupInput;
use Apollo\Identity\Contracts\AccessDenied;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;
use JsonException;

final readonly class ExcursionController
{
    private const MAX_BODY_BYTES = 131072;

    private const UUID_RULE = 'regex:/^'.ExcursionText::UUID.'$/D';

    private const SINGLE_LINE = 'regex:/^[^\x00-\x1f\x7f-\x9f]+$/uD';

    private const MULTILINE = 'regex:/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]*$/uD';

    private const NONBLANK = 'regex:/[^\s\p{Z}\p{M}]/u';

    private const TIME_RULE = 'regex:/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/D';

    public function __construct(private Excursions $excursions) {}

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [
                'name'   => ['sometimes', 'required', 'string', 'max:160', self::SINGLE_LINE, self::NONBLANK],
                'active' => ['sometimes', 'string', 'in:true,false'],
                'page'   => $this->pageRules(),
            ]);
            $filters = [];
            if (isset($params['name'])) {
                $filters['name'] = $params['name'];
            }
            if (isset($params['active'])) {
                $filters['active'] = $params['active'] === 'true';
            }

            return $this->excursions->listExcursions($filters, (int) ($params['page'] ?? 1));
        });
    }

    public function show(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->excursions->findExcursion($id)];
        });
    }

    public function history(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $params = $this->query($request, ['page' => $this->pageRules()]);

            return $this->excursions->excursionHistory($id, (int) ($params['page'] ?? 1));
        });
    }

    public function availability(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $countRule = ['required', 'string', 'regex:/^(?:0|[1-9][0-9]{0,2})$/D'];
            $params = $this->query($request, [
                'date'     => ['required', 'string', 'date_format:Y-m-d', 'regex:/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/'],
                'adults'   => $countRule,
                'children' => $countRule,
                'infants'  => $countRule,
            ]);

            return ['data' => $this->excursions->availability(
                $id,
                $params['date'],
                (int) $params['adults'],
                (int) $params['children'],
                (int) $params['infants'],
            )];
        });
    }

    public function pickup(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $params = $this->query($request, [
                'place_id'    => $this->idRules(required: true),
                'shift_id'    => $this->idRules(),
                'supplier_id' => $this->idRules(),
            ]);

            return ['data' => $this->excursions->resolvePickup(
                $id,
                $params['place_id'],
                $params['shift_id'] ?? null,
                $params['supplier_id'] ?? null,
            )];
        });
    }

    public function changeExcursion(Request $request, ?string $id = null): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $raw = $request->getContent();
            if ($raw === '' || strlen($raw) > self::MAX_BODY_BYTES) {
                throw new InvalidArgumentException('Request body is empty or oversized.');
            }
            $body = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
            if (! is_array($body) || array_is_list($body)) {
                throw new InvalidArgumentException('Request body must be a JSON object.');
            }

            $isRevision = $id !== null;
            $data = $this->validate($body, [
                'operation_id'       => $this->idRules(required: true),
                'expected_revision'  => ['required', 'integer:strict', $isRevision ? 'between:1,2147483646' : 'in:0'],
                'name'               => ['required', 'string', 'max:160', self::SINGLE_LINE, self::NONBLANK],
                'description'        => [$isRevision ? 'present' : 'sometimes', 'nullable', 'string', 'max:2000', self::MULTILINE, self::NONBLANK],
                'active'             => ['required', 'boolean:strict'],
                'duration_minutes'   => [$isRevision ? 'present' : 'sometimes', 'nullable', 'integer:strict', 'between:1,10080'],
                'transport_included' => ['required', 'boolean:strict'],
                'children_allowed'   => ['required', 'boolean:strict'],
                'infants_allowed'    => ['required', 'boolean:strict'],
                'min_passengers'     => [$isRevision ? 'present' : 'sometimes', 'nullable', 'integer:strict', 'between:1,999'],
                'max_passengers'     => [$isRevision ? 'present' : 'sometimes', 'nullable', 'integer:strict', 'between:1,999'],
                'weekdays'           => ['required', 'array', 'list', 'min:1', 'max:7'],
                'weekdays.*'         => ['integer:strict', 'between:1,7'],
                'seasons'            => ['present', 'array', 'list', 'max:50'],
                'closed_dates'       => ['present', 'array', 'list', 'max:366'],
                'closed_dates.*'     => ['required', 'string', 'date_format:Y-m-d', 'regex:/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/'],
                'shifts'             => ['required', 'array', 'list', 'min:1', 'max:20'],
                'supplier_ids'       => ['present', 'array', 'list', 'max:20'],
                'supplier_ids.*'     => $this->idRules(required: true),
            ]);

            $seasons = [];
            foreach ($data['seasons'] as $season) {
                if (! is_array($season) || array_is_list($season)) {
                    throw new InvalidArgumentException('Season item must be an object.');
                }
                $validatedSeason = $this->validate($season, [
                    'starts_on' => ['required', 'string', 'date_format:Y-m-d', 'regex:/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/'],
                    'ends_on'   => ['sometimes', 'nullable', 'string', 'date_format:Y-m-d', 'regex:/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/'],
                ]);
                $seasons[] = [
                    'starts_on' => $validatedSeason['starts_on'],
                    'ends_on'   => $validatedSeason['ends_on'] ?? null,
                ];
            }

            $shifts = [];
            foreach ($data['shifts'] as $shift) {
                if (! is_array($shift) || array_is_list($shift)) {
                    throw new InvalidArgumentException('Shift item must be an object.');
                }
                $validatedShift = $this->validate($shift, [
                    'id'             => ['sometimes', 'nullable', 'string', self::UUID_RULE],
                    'name'           => ['required', 'string', 'max:80', self::SINGLE_LINE, self::NONBLANK],
                    'departure_time' => ['required', 'string', self::TIME_RULE],
                    'active'         => ['required', 'boolean:strict'],
                ]);
                $shifts[] = [
                    'id'             => $validatedShift['id'] ?? null,
                    'name'           => $validatedShift['name'],
                    'departure_time' => $validatedShift['departure_time'],
                    'active'         => $validatedShift['active'],
                ];
            }

            $command = new ExcursionCommand(
                $id ?? $data['operation_id'],
                $data['operation_id'],
                $data['expected_revision'],
                new ExcursionInput(
                    $data['name'],
                    $data['description'] ?? null,
                    $data['active'],
                    $data['duration_minutes'] ?? null,
                    $data['transport_included'],
                    $data['children_allowed'],
                    $data['infants_allowed'],
                    $data['min_passengers'] ?? null,
                    $data['max_passengers'] ?? null,
                    $data['weekdays'],
                    $seasons,
                    $data['closed_dates'],
                    $shifts,
                    $data['supplier_ids'],
                ),
            );

            return ['data' => $this->excursions->applyExcursion($command)];
        });
    }

    public function listPickups(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $params = $this->query($request, [
                'place_id' => $this->idRules(),
                'shift_id' => $this->idRules(),
                'active'   => ['sometimes', 'string', 'in:true,false'],
                'page'     => $this->pageRules(),
            ]);
            $filters = [];
            foreach (['place_id', 'shift_id'] as $key) {
                if (isset($params[$key])) {
                    $filters[$key] = $params[$key];
                }
            }
            if (isset($params['active'])) {
                $filters['active'] = $params['active'] === 'true';
            }

            return $this->excursions->listPickups($id, $filters, (int) ($params['page'] ?? 1));
        });
    }

    public function showPickup(Request $request, string $id, string $pickup): JsonResponse
    {
        return $this->respond(function () use ($request, $id, $pickup): array {
            $this->query($request, []);

            return ['data' => $this->excursions->findPickup($id, $pickup)];
        });
    }

    public function pickupHistory(Request $request, string $id, string $pickup): JsonResponse
    {
        return $this->respond(function () use ($request, $id, $pickup): array {
            $params = $this->query($request, ['page' => $this->pageRules()]);

            return $this->excursions->pickupHistory($id, $pickup, (int) ($params['page'] ?? 1));
        });
    }

    public function changePickup(Request $request, string $id, ?string $pickup = null): JsonResponse
    {
        return $this->respond(function () use ($request, $id, $pickup): array {
            $raw = $request->getContent();
            if ($raw === '' || strlen($raw) > self::MAX_BODY_BYTES) {
                throw new InvalidArgumentException('Request body is empty or oversized.');
            }
            $body = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
            if (! is_array($body) || array_is_list($body)) {
                throw new InvalidArgumentException('Request body must be a JSON object.');
            }

            $isRevision = $pickup !== null;
            $data = $this->validate($body, [
                'operation_id'      => $this->idRules(required: true),
                'expected_revision' => ['required', 'integer:strict', $isRevision ? 'between:1,2147483646' : 'in:0'],
                'place_id'          => $this->idRules(required: true),
                'shift_id'          => [$isRevision ? 'present' : 'sometimes', 'nullable', 'string', self::UUID_RULE],
                'supplier_id'       => [$isRevision ? 'present' : 'sometimes', 'nullable', 'string', self::UUID_RULE],
                'pickup_time'       => ['required', 'string', self::TIME_RULE],
                'location'          => ['required', 'string', 'max:160', self::SINGLE_LINE, self::NONBLANK],
                'instructions'      => [$isRevision ? 'present' : 'sometimes', 'nullable', 'string', 'max:500', self::MULTILINE, self::NONBLANK],
                'active'            => ['required', 'boolean:strict'],
            ]);

            $command = new PickupCommand(
                $id,
                $pickup ?? $data['operation_id'],
                $data['operation_id'],
                $data['expected_revision'],
                new PickupInput(
                    $data['place_id'],
                    $data['shift_id'] ?? null,
                    $data['supplier_id'] ?? null,
                    $data['pickup_time'],
                    $data['location'],
                    $data['instructions'] ?? null,
                    $data['active'],
                ),
            );

            return ['data' => $this->excursions->applyPickup($command)];
        });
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
        return ['sometimes', 'required', 'string', 'regex:/^[1-9][0-9]{0,3}$/D', 'numeric', 'max:'.Excursions::MAX_PAGE];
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
        try {
            return response()->json($operation());
        } catch (AccessDenied) {
            return response()->json(['error' => ['code' => 'access_denied']], 403);
        } catch (ExcursionNotFound) {
            return response()->json(['error' => ['code' => 'not_found']], 404);
        } catch (ExcursionConflict $conflict) {
            return response()->json(['error' => ['code' => $conflict->errorCode]], 409);
        } catch (InvalidArgumentException|JsonException|ValidationException) {
            return response()->json(['error' => ['code' => 'validation_failed']], 422);
        }
    }
}
