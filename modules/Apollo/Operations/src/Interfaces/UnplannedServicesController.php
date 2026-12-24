<?php

declare(strict_types=1);

namespace Apollo\Operations\Interfaces;

use Apollo\Operations\Application\UnplannedServices;
use Apollo\Operations\Domain\OperationText;
use Apollo\Operations\Domain\RegularizationState;
use Apollo\Operations\Domain\UnplannedOrigin;
use Apollo\Operations\Domain\UnplannedServiceInput;
use Apollo\Operations\Domain\UnplannedServicePolicy;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use InvalidArgumentException;

final readonly class UnplannedServicesController
{
    use HandlesOperationRequests;

    private const MULTILINE = 'regex:/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]*$/uD';

    public function __construct(private UnplannedServices $services) {}

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [
                'regularization_status' => ['sometimes', 'required', Rule::in(RegularizationState::STATUSES)],
                'page'                  => $this->pageRules(),
            ]);

            return $this->services->list($params['regularization_status'] ?? null, (int) ($params['page'] ?? 1));
        });
    }

    public function events(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $params = $this->query($request, ['page' => $this->pageRules()]);

            return $this->services->events($id, (int) ($params['page'] ?? 1));
        });
    }

    /** Every declared field is present, so nothing is omitted by accident from a record that cannot be edited. */
    public function register(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $line = static fn (int $max): array => ['string', 'max:'.$max, self::SINGLE_LINE, self::NONBLANK];
            $text = static fn (int $max): array => ['string', 'max:'.$max, self::MULTILINE, self::NONBLANK];
            $data = $this->validate($this->jsonBody($request), [
                'operation_id'         => $this->idRules(required: true),
                'expected_revision'    => ['required', 'integer:strict', 'in:0'],
                'origin'               => ['required', 'string', Rule::enum(UnplannedOrigin::class)],
                'lead_name'            => ['required', ...$line(160)],
                'adults'               => ['required', 'integer:strict', 'between:0,999'],
                'children'             => ['required', 'integer:strict', 'between:0,999'],
                'infants'              => ['required', 'integer:strict', 'between:0,999'],
                'origin_id'            => $this->idRules(required: true),
                'destination_id'       => $this->idRules(required: true),
                'scheduled_at'         => ['required', 'string', 'max:64'],
                'mode'                 => ['required', 'string', Rule::in(UnplannedServiceInput::MODES)],
                'flight'               => ['present', 'nullable', ...$line(20)],
                'phone'                => ['present', 'nullable', 'string', 'max:40'],
                'language'             => ['present', 'nullable', 'string', 'max:2'],
                'claimed_agency_name'  => ['present', 'nullable', ...$line(160)],
                'internal_note'        => ['present', 'nullable', ...$text(2000)],
                'authorized_by'        => ['required', ...$line(160)],
                'authorization_reason' => ['required', ...$text(500)],
                'evidence'             => ['required', 'array:available,kinds,note'],
                'evidence.available'   => ['required', 'boolean:strict'],
                'evidence.kinds'       => ['present', 'array', 'list'],
                'evidence.kinds.*'     => ['required', 'string', Rule::in(UnplannedServicePolicy::EVIDENCE_KINDS)],
                'evidence.note'        => ['present', 'nullable', ...$text(500)],
            ]);
            $evidence = $data['evidence'];
            if ($evidence['available'] !== ($evidence['kinds'] !== [])) {
                throw new InvalidArgumentException('Declared evidence and its kinds must agree.');
            }

            return ['data' => $this->services->register($data['operation_id'], new UnplannedServiceInput(
                UnplannedOrigin::from($data['origin']),
                $data['lead_name'],
                $data['adults'],
                $data['children'],
                $data['infants'],
                $data['origin_id'],
                $data['destination_id'],
                $data['scheduled_at'],
                $data['mode'],
                $data['flight'],
                $data['phone'],
                $data['language'],
                $data['claimed_agency_name'],
                $data['internal_note'],
                $data['authorized_by'],
                $data['authorization_reason'],
                $evidence['kinds'],
                $evidence['note'],
            ))];
        });
    }

    public function regularize(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $data = $this->validate($this->jsonBody($request), [
                'operation_id'      => $this->idRules(required: true),
                'expected_revision' => ['required', 'integer:strict', 'between:1,2147483646'],
                'target_status'     => ['required', 'string', Rule::in(RegularizationState::TARGETS)],
                'reason'            => ['required', 'string', 'max:500', self::MULTILINE, self::NONBLANK],
                'resolution'        => ['sometimes', 'required', 'string', 'max:500', self::MULTILINE, self::NONBLANK],
                'route_id'          => $this->idRules(),
            ]);

            return ['data' => $this->services->regularize(
                $id,
                $data['operation_id'],
                $data['expected_revision'],
                $data['target_status'],
                (string) OperationText::normalizeOptionalReason($data['reason']),
                OperationText::normalizeOptionalReason($data['resolution'] ?? null),
                $data['route_id'] ?? null,
            )];
        });
    }
}
