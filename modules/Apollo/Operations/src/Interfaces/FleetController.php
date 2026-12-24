<?php

declare(strict_types=1);

namespace Apollo\Operations\Interfaces;

use Apollo\Operations\Application\Fleet;
use Apollo\Operations\Application\FleetCommand;
use Apollo\Operations\Domain\DriverInput;
use Apollo\Operations\Domain\FleetInput;
use Apollo\Operations\Domain\FleetKind;
use Apollo\Operations\Domain\FleetText;
use Apollo\Operations\Domain\VehicleInput;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final readonly class FleetController
{
    use HandlesOperationRequests;

    public function __construct(private Fleet $fleet) {}

    public function drivers(Request $request): JsonResponse
    {
        return $this->index($request, FleetKind::Driver);
    }

    public function driver(Request $request, string $id): JsonResponse
    {
        return $this->show($request, FleetKind::Driver, $id);
    }

    public function driverHistory(Request $request, string $id): JsonResponse
    {
        return $this->history($request, FleetKind::Driver, $id);
    }

    public function changeDriver(Request $request, ?string $id = null): JsonResponse
    {
        return $this->change($request, $id, [
            'phone'              => ['present', 'nullable', 'string', 'max:40'],
            'languages'          => ['present', 'array', 'list', 'max:'.DriverInput::MAX_LANGUAGES],
            'languages.*'        => ['required', 'string', 'regex:/^[a-z]{2}$/D', 'distinct:strict'],
            'license_expires_on' => ['present', 'nullable', 'string', 'date_format:Y-m-d'],
        ], static fn (array $data): DriverInput => new DriverInput(
            $data['name'], $data['phone'], $data['languages'], $data['license_expires_on'], $data['active'], $data['unavailability'],
        ));
    }

    public function vehicles(Request $request): JsonResponse
    {
        return $this->index($request, FleetKind::Vehicle);
    }

    public function vehicle(Request $request, string $id): JsonResponse
    {
        return $this->show($request, FleetKind::Vehicle, $id);
    }

    public function vehicleHistory(Request $request, string $id): JsonResponse
    {
        return $this->history($request, FleetKind::Vehicle, $id);
    }

    public function changeVehicle(Request $request, ?string $id = null): JsonResponse
    {
        return $this->change($request, $id, [
            'plate'              => ['present', 'nullable', 'string', 'max:20', self::SINGLE_LINE, self::NONBLANK],
            'vehicle_type'       => ['required', 'string', 'max:80', self::SINGLE_LINE, self::NONBLANK],
            'passenger_capacity' => ['required', 'integer:strict', 'between:1,999'],
            'luggage_capacity'   => ['present', 'nullable', 'integer:strict', 'between:0,999'],
        ], static fn (array $data): VehicleInput => new VehicleInput(
            $data['name'], $data['plate'], $data['vehicle_type'], $data['passenger_capacity'],
            $data['luggage_capacity'], $data['active'], $data['unavailability'],
        ));
    }

    private function index(Request $request, FleetKind $kind): JsonResponse
    {
        return $this->respond(function () use ($request, $kind): array {
            $params = $this->query($request, [
                'q'      => ['sometimes', 'required', 'string', 'max:80', self::SINGLE_LINE, self::NONBLANK],
                'active' => ['sometimes', 'required', 'string', 'in:true,false'],
                'page'   => $this->pageRules(),
            ]);
            $filters = isset($params['q']) ? ['q' => $params['q']] : [];
            if (isset($params['active'])) {
                $filters['active'] = $params['active'] === 'true';
            }

            return $this->fleet->list($kind, $filters, (int) ($params['page'] ?? 1));
        });
    }

    private function show(Request $request, FleetKind $kind, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $kind, $id): array {
            $this->query($request, []);

            return ['data' => $this->fleet->find($kind, $id)];
        });
    }

    private function history(Request $request, FleetKind $kind, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $kind, $id): array {
            $params = $this->query($request, ['page' => $this->pageRules()]);

            return $this->fleet->history($kind, $id, (int) ($params['page'] ?? 1));
        });
    }

    /**
     * Every write carries the complete record, so nothing is cleared or kept by omission.
     *
     * @param  array<string, mixed>  $rules
     * @param  callable(array<string, mixed>): FleetInput  $input
     */
    private function change(Request $request, ?string $id, array $rules, callable $input): JsonResponse
    {
        return $this->respond(function () use ($request, $id, $rules, $input): array {
            $data = $this->validate($this->jsonBody($request), [
                'operation_id'               => $this->idRules(required: true),
                'expected_revision'          => ['required', 'integer:strict', $id === null ? 'in:0' : 'between:1,2147483646'],
                'name'                       => ['required', 'string', 'max:80', self::SINGLE_LINE, self::NONBLANK],
                'active'                     => ['required', 'boolean:strict'],
                'unavailability'             => ['present', 'array', 'list', 'max:'.FleetText::MAX_PERIODS],
                'unavailability.*'           => ['required', 'array:starts_at,ends_at,reason'],
                'unavailability.*.starts_at' => ['required', 'string', 'max:64'],
                'unavailability.*.ends_at'   => ['required', 'string', 'max:64'],
                'unavailability.*.reason'    => ['required', 'string', 'max:'.FleetText::MAX_REASON_LENGTH, self::SINGLE_LINE, self::NONBLANK],
                ...$rules,
            ]);

            return ['data' => $this->fleet->apply(new FleetCommand(
                $id ?? $data['operation_id'],
                $data['operation_id'],
                $data['expected_revision'],
                $input($data),
            ))];
        });
    }
}
