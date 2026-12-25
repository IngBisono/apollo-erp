<?php

declare(strict_types=1);

namespace Apollo\Reservations\Interfaces;

use Apollo\Reservations\Application\ReservationFieldInvalid;
use Apollo\Reservations\Application\VoucherLogos;
use Apollo\Reservations\Application\VoucherSettings;
use Apollo\Reservations\Application\VoucherSettingsCommand;
use Apollo\Reservations\Domain\VoucherBrand;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use InvalidArgumentException;
use stdClass;

final readonly class VoucherSettingsController
{
    use HandlesReservationRequests;

    /** The logo travels as Base64, a third larger than its bytes, next to the texts. */
    private const MAX_SETTINGS_BYTES = 131072 + VoucherLogos::MAX_BYTES * 4 / 3;

    public function __construct(private VoucherSettings $settings) {}

    public function show(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $this->query($request, []);

            return ['data' => $this->settings->show()];
        });
    }

    public function save(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            // Before reading a body this large.
            $this->settings->authorize();
            $input = $this->validate($this->jsonBody($request, (int) self::MAX_SETTINGS_BYTES), [
                'operation_id'      => $this->idRules(required: true),
                'expected_revision' => ['required', 'integer:strict', 'between:0,2147483646'],
                'company'           => ['required'],
                'instructions'      => ['required'],
                'logo'              => ['required'],
            ]);
            $company = $this->fields($input['company'], 'company', array_keys(VoucherBrand::COMPANY));
            foreach ($company as $field => $value) {
                if (! is_string($value)) {
                    throw new ReservationFieldInvalid('company.'.$field);
                }
            }
            $instructions = $this->fields($input['instructions'], 'instructions', VoucherBrand::TYPES);
            foreach ($instructions as $type => $lines) {
                if (! is_array($lines) || array_filter($lines, is_string(...)) !== $lines) {
                    throw new ReservationFieldInvalid('instructions.'.$type);
                }
            }
            [$logo, $remove] = $this->logo($input['logo']);

            return ['data' => $this->settings->save(new VoucherSettingsCommand(
                $input['operation_id'], $input['expected_revision'], new VoucherBrand($company, $instructions), $logo, $remove,
            ))];
        });
    }

    public function history(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, ['page' => $this->pageRules()]);

            return $this->settings->history((int) ($params['page'] ?? 1));
        });
    }

    /** @param list<string> $names @return array<string, mixed> Exactly these fields, in this order. */
    private function fields(mixed $value, string $field, array $names): array
    {
        $values = $value instanceof stdClass ? (array) $value : [];
        if (count($values) !== count($names) || array_diff($names, array_keys($values)) !== []) {
            throw new ReservationFieldInvalid($field);
        }

        return array_replace(array_flip($names), $values);
    }

    /** @return array{?string, bool} Bytes of a new logo, and whether to remove the current one. */
    private function logo(mixed $value): array
    {
        $choice = $value instanceof stdClass ? (array) $value : [];
        if ($choice === ['action' => 'keep'] || $choice === ['action' => 'remove']) {
            return [null, $choice['action'] === 'remove'];
        }
        if (count($choice) !== 2 || ($choice['action'] ?? null) !== 'replace' || ! is_string($choice['content'] ?? null)) {
            throw new InvalidArgumentException('Invalid logo choice.');
        }
        $bytes = base64_decode($choice['content'], true);
        if ($bytes === false || $bytes === '') {
            throw new ReservationFieldInvalid('logo');
        }

        return [$bytes, false];
    }
}
