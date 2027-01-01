<?php

declare(strict_types=1);

namespace Apollo\Operations\Interfaces;

use Apollo\Operations\Application\Operations;
use Apollo\Operations\Application\ServiceCosts;
use Apollo\Operations\Domain\AssignmentInput;
use Apollo\Operations\Domain\MissionState;
use Apollo\Operations\Domain\NoShowInput;
use Apollo\Operations\Domain\OperationText;
use Apollo\Operations\Domain\ServiceCost;
use Apollo\Operations\Domain\ServiceIndicators;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use InvalidArgumentException;

final readonly class OperationsController
{
    use HandlesOperationRequests;

    private const MULTILINE = 'regex:/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]*$/uD';

    public function __construct(private Operations $operations, private ServiceCosts $costs) {}

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [
                'date'             => ['required', 'string', 'date_format:Y-m-d', 'regex:/^(?!0000)/'],
                'planning_status'  => ['sometimes', 'required', Rule::in(MissionState::PLANNING_STATUSES)],
                'execution_status' => ['sometimes', 'required', Rule::in(MissionState::EXECUTION_STATUSES)],
                'type'             => ['sometimes', 'required', Rule::in(['transfer', 'excursion'])],
                'mode'             => ['sometimes', 'required', Rule::in(['private', 'shared'])],
                'driver_id'        => $this->idRules(),
                'vehicle_id'       => $this->idRules(),
                'supplier_id'      => $this->idRules(),
                'indicator'        => ['sometimes', 'required', Rule::in(ServiceIndicators::ALL)],
                'sort'             => ['sometimes', 'required', Rule::in(['time', 'priority'])],
                'closed'           => ['sometimes', 'required', Rule::in(['true', 'false'])],
                'page'             => $this->pageRules(),
            ]);
            if (! OperationText::isDate($params['date'])) {
                throw new InvalidArgumentException('Invalid business date filter.');
            }
            $filters = ['closed' => ($params['closed'] ?? 'false') === 'true'];
            foreach (['planning_status', 'execution_status', 'type', 'mode', 'driver_id', 'vehicle_id', 'supplier_id', 'indicator', 'sort'] as $key) {
                if (isset($params[$key])) {
                    $filters[$key] = $params[$key];
                }
            }

            return $this->operations->listServices($params['date'], $filters, (int) ($params['page'] ?? 1));
        });
    }

    public function show(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->operations->findService($id)];
        });
    }

    public function events(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $params = $this->query($request, ['page' => $this->pageRules()]);

            return $this->operations->events($id, (int) ($params['page'] ?? 1));
        });
    }

    public function serviceCosts(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $date = ['required', 'string', 'date_format:Y-m-d', 'regex:/^(?!0000)/'];
            $params = $this->query($request, [
                'from'        => $date,
                'to'          => $date,
                'supplier_id' => $this->idRules(),
                'status'      => ['sometimes', 'required', Rule::in([...ServiceCost::OWED, 'unresolved'])],
                'page'        => $this->pageRules(),
            ]);

            return $this->costs->list($params['from'], $params['to'], $params['supplier_id'] ?? null, match ($params['status'] ?? null) {
                null         => ServiceCost::OWED,
                'unresolved' => ServiceCost::UNRESOLVED,
                default      => [$params['status']],
            }, (int) ($params['page'] ?? 1));
        });
    }

    public function costs(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $params = $this->query($request, ['page' => $this->pageRules()]);

            return $this->costs->history($id, (int) ($params['page'] ?? 1));
        });
    }

    public function costOptions(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->costs->options($id)];
        });
    }

    public function chooseCost(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $data = $this->validate($this->jsonBody($request), [
                'operation_id'      => $this->idRules(required: true),
                'expected_revision' => ['required', 'integer:strict', 'between:0,2147483647'],
                'rate_id'           => $this->idRules(required: true),
                'reason'            => ['sometimes', 'nullable', 'string', 'max:500', self::MULTILINE, self::NONBLANK],
            ]);

            return ['data' => $this->costs->choose($id, $data['operation_id'], $data['expected_revision'], $data['rate_id'],
                OperationText::normalizeOptionalReason($data['reason'] ?? null))];
        });
    }

    public function suppliers(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [
                'service'      => ['sometimes', 'required', Rule::in(['transport', 'excursion'])],
                'excursion_id' => $this->idRules(),
                'mission_id'   => $this->idRules(),
                'supplier_id'  => $this->idRules(),
            ]);

            return ['data' => $this->operations->suppliers(
                $params['service'] ?? 'transport',
                $params['excursion_id'] ?? null,
                $params['mission_id'] ?? null,
                $params['supplier_id'] ?? null,
            )];
        });
    }

    public function resources(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->operations->resources($id)];
        });
    }

    public function assign(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $body = $this->jsonBody($request);
            $data = $this->validate($body, [
                'operation_id'      => $this->idRules(required: true),
                'expected_revision' => ['required', 'integer:strict', 'between:1,2147483647'],
                'assignment'        => ['present'],
                'accept_overlap'    => ['sometimes', 'required', 'boolean:strict'],
                'reason'            => ['sometimes', 'nullable', 'string', 'max:500', self::MULTILINE, self::NONBLANK],
            ]);

            $assignment = $this->parseAssignment($body['assignment']);
            if (array_key_exists('accept_overlap', $data) && $assignment->driverId === null) {
                throw new InvalidArgumentException('accept_overlap belongs only to an own-fleet assignment by id.');
            }
            $reason = OperationText::normalizeOptionalReason($data['reason'] ?? null);

            return ['data' => $this->operations->assign(
                $id,
                $data['operation_id'],
                $data['expected_revision'],
                $assignment,
                $reason,
                $data['accept_overlap'] ?? false,
            )];
        });
    }

    public function transition(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $body = $this->jsonBody($request);
            $data = $this->validate($body, [
                'operation_id'      => $this->idRules(required: true),
                'expected_revision' => ['required', 'integer:strict', 'between:1,2147483647'],
                'target_status'     => ['required', 'string', Rule::in(MissionState::TRANSITION_TARGET_STATUSES)],
                'reason'            => ['sometimes', 'nullable', 'string', 'max:500', self::MULTILINE, self::NONBLANK],
            ]);

            $reason = OperationText::normalizeOptionalReason($data['reason'] ?? null);

            return ['data' => $this->operations->transition(
                $id,
                $data['operation_id'],
                $data['expected_revision'],
                $data['target_status'],
                $reason,
            )];
        });
    }

    public function noShow(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $body = $this->jsonBody($request);
            $data = $this->validate($body, [
                'operation_id'                    => $this->idRules(required: true),
                'expected_revision'               => ['required', 'integer:strict', 'between:1,2147483647'],
                'arrived_at'                      => ['required', 'string', 'max:64'],
                'wait_ended_at'                   => ['required', 'string', 'max:64'],
                'contact_attempts'                => ['required', 'array', 'min:1', 'max:'.NoShowInput::MAX_CONTACT_ATTEMPTS],
                'contact_attempts.*.channel'      => ['required', 'string', Rule::in(NoShowInput::CHANNELS)],
                'contact_attempts.*.attempted_at' => ['required', 'string', 'max:64'],
                'contact_attempts.*.result'       => ['required', 'string', Rule::in(NoShowInput::RESULTS)],
                'reason'                          => ['required', 'string', 'max:'.NoShowInput::MAX_REASON_LENGTH, self::MULTILINE, self::NONBLANK],
            ]);
            if (! array_is_list($body['contact_attempts'])) {
                throw new InvalidArgumentException('Contact attempts must be a list.');
            }
            $allowedAttemptKeys = ['channel' => true, 'attempted_at' => true, 'result' => true];
            foreach ($body['contact_attempts'] as $attempt) {
                if (! is_array($attempt) || array_is_list($attempt) || array_diff_key($attempt, $allowedAttemptKeys) !== []) {
                    throw new InvalidArgumentException('Unknown fields in contact attempt.');
                }
            }
            $input = NoShowInput::create(
                $data['arrived_at'],
                $data['wait_ended_at'],
                $data['contact_attempts'],
                $data['reason'],
            );

            return ['data' => $this->operations->recordNoShow(
                $id,
                $data['operation_id'],
                $data['expected_revision'],
                $input,
            )];
        });
    }

    public function routeReview(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $body = $this->jsonBody($request);
            $data = $this->validate($body, [
                'operation_id'      => $this->idRules(required: true),
                'expected_revision' => ['required', 'integer:strict', 'between:1,2147483647'],
                'accept_overlap'    => ['sometimes', 'required', 'boolean:strict'],
                'reason'            => ['sometimes', 'nullable', 'string', 'max:500', self::MULTILINE, self::NONBLANK],
            ]);

            $reason = OperationText::normalizeOptionalReason($data['reason'] ?? null);

            return ['data' => $this->operations->reviewRoute(
                $id,
                $data['operation_id'],
                $data['expected_revision'],
                $reason,
                $data['accept_overlap'] ?? false,
            )];
        });
    }

    private function parseAssignment(mixed $raw): AssignmentInput
    {
        if ($raw === null) {
            return AssignmentInput::clear();
        }
        if (! is_array($raw) || array_is_list($raw)) {
            throw new InvalidArgumentException('Assignment must be null or an assignment object.');
        }
        $kind = $raw['kind'] ?? null;
        if ($kind === 'own' && (array_key_exists('driver_id', $raw) || array_key_exists('vehicle_id', $raw))) {
            $validated = $this->validate($raw, [
                'kind'       => ['required', 'in:own'],
                'driver_id'  => $this->idRules(required: true),
                'vehicle_id' => $this->idRules(required: true),
            ]);

            return AssignmentInput::ownFleet($validated['driver_id'], $validated['vehicle_id']);
        }
        if ($kind === 'own') {
            $validated = $this->validate($raw, [
                'kind'          => ['required', 'in:own'],
                'driver_name'   => ['required', 'string', 'max:80', self::SINGLE_LINE, self::NONBLANK],
                'vehicle_label' => ['required', 'string', 'max:80', self::SINGLE_LINE, self::NONBLANK],
            ]);

            return AssignmentInput::own($validated['driver_name'], $validated['vehicle_label']);
        }
        if ($kind === 'supplier') {
            $validated = $this->validate($raw, [
                'kind'          => ['required', 'in:supplier'],
                'supplier_id'   => $this->idRules(required: true),
                'driver_name'   => ['sometimes', 'nullable', 'string', 'max:80', self::SINGLE_LINE, self::NONBLANK],
                'vehicle_label' => ['sometimes', 'nullable', 'string', 'max:80', self::SINGLE_LINE, self::NONBLANK],
            ]);

            return AssignmentInput::supplier(
                $validated['supplier_id'],
                $validated['driver_name'] ?? null,
                $validated['vehicle_label'] ?? null,
            );
        }

        throw new InvalidArgumentException('Invalid assignment kind.');
    }
}
