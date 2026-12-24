<?php

declare(strict_types=1);

namespace Apollo\Operations\Interfaces;

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Operations\Application\OperationConflict;
use Apollo\Operations\Application\OperationNotFound;
use Apollo\Operations\Application\Operations;
use Apollo\Operations\Domain\AssignmentInput;
use Apollo\Operations\Domain\MissionState;
use Apollo\Operations\Domain\NoShowInput;
use Apollo\Operations\Domain\OperationText;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;
use JsonException;

final readonly class OperationsController
{
    private const MAX_BODY_BYTES = 65536;

    private const UUID_RULE = 'regex:/^'.OperationText::UUID.'$/D';

    private const SINGLE_LINE = 'regex:/^[^\x00-\x1f\x7f-\x9f]+$/uD';

    private const MULTILINE = 'regex:/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]*$/uD';

    private const NONBLANK = 'regex:/[^\s\p{Z}\p{M}]/u';

    public function __construct(private Operations $operations) {}

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [
                'date'             => ['required', 'string', 'date_format:Y-m-d', 'regex:/^(?!0000)/'],
                'planning_status'  => ['sometimes', 'required', Rule::in(MissionState::PLANNING_STATUSES)],
                'execution_status' => ['sometimes', 'required', Rule::in(MissionState::EXECUTION_STATUSES)],
                'type'             => ['sometimes', 'required', Rule::in(['transfer', 'excursion'])],
                'mode'             => ['sometimes', 'required', Rule::in(['private', 'shared'])],
                'closed'           => ['sometimes', 'required', Rule::in(['true', 'false'])],
                'page'             => $this->pageRules(),
            ]);
            if (! OperationText::isDate($params['date'])) {
                throw new InvalidArgumentException('Invalid business date filter.');
            }
            $filters = ['closed' => ($params['closed'] ?? 'false') === 'true'];
            foreach (['planning_status', 'execution_status', 'type', 'mode'] as $key) {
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

    public function suppliers(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [
                'service'      => ['sometimes', 'required', Rule::in(['transport', 'excursion'])],
                'excursion_id' => $this->idRules(),
            ]);

            return ['data' => $this->operations->suppliers(
                $params['service'] ?? 'transport',
                $params['excursion_id'] ?? null,
            )];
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
                'reason'            => ['sometimes', 'nullable', 'string', 'max:500', self::MULTILINE, self::NONBLANK],
            ]);

            $assignment = $this->parseAssignment($body['assignment']);
            $reason = OperationText::normalizeOptionalReason($data['reason'] ?? null);

            return ['data' => $this->operations->assign(
                $id,
                $data['operation_id'],
                $data['expected_revision'],
                $assignment,
                $reason,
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
                'reason'            => ['sometimes', 'nullable', 'string', 'max:500', self::MULTILINE, self::NONBLANK],
            ]);

            $reason = OperationText::normalizeOptionalReason($data['reason'] ?? null);

            return ['data' => $this->operations->reviewRoute(
                $id,
                $data['operation_id'],
                $data['expected_revision'],
                $reason,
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

    /** @return array<string, mixed> */
    private function jsonBody(Request $request): array
    {
        $raw = $request->getContent();
        if ($raw === '' || strlen($raw) > self::MAX_BODY_BYTES) {
            throw new InvalidArgumentException('Request body is empty or oversized.');
        }
        $decoded = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
        if (! is_array($decoded) || array_is_list($decoded)) {
            throw new InvalidArgumentException('Request body must be a JSON object.');
        }

        return $decoded;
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
        return ['sometimes', 'required', 'string', 'regex:/^[1-9][0-9]{0,3}$/D', 'numeric', 'max:'.Operations::MAX_PAGE];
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
        } catch (OperationNotFound) {
            return response()->json(['error' => ['code' => 'not_found']], 404);
        } catch (OperationConflict $conflict) {
            return response()->json(['error' => ['code' => $conflict->errorCode]], 409);
        } catch (InvalidArgumentException|JsonException|ValidationException) {
            return response()->json(['error' => ['code' => 'validation_failed']], 422);
        }
    }
}
