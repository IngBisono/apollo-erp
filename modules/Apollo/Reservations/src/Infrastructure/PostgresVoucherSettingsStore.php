<?php

declare(strict_types=1);

namespace Apollo\Reservations\Infrastructure;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Reservations\Application\Reservations;
use Apollo\Reservations\Application\VoucherSettingsCommand;
use Apollo\Reservations\Application\VoucherSettingsStore;
use Apollo\Reservations\Domain\VoucherBrand;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresVoucherSettingsStore implements VoucherSettingsStore
{
    public function __construct(private ConnectionInterface $database) {}

    public function current(string $operator): ?array
    {
        $row = $this->rows($operator)->orderByDesc('revision')->first();

        return $row === null ? null : $this->settings($row);
    }

    public function saved(string $operator, string $operationId): ?array
    {
        $row = $this->rows($operator)->where('operation_id', $operationId)->first();

        return $row === null ? null : [
            'settings'            => $this->settings($row),
            'fingerprint'         => $row->fingerprint,
            'actor_user_id'       => (int) $row->actor_user_id,
            'actor_membership_id' => $row->actor_membership_id,
        ];
    }

    public function add(AuthorizedActor $actor, VoucherSettingsCommand $command, ?string $logo): array
    {
        $values = [
            'revision'     => $command->expectedRevision + 1,
            'company'      => json_encode($command->brand->company, JSON_THROW_ON_ERROR),
            'instructions' => json_encode($command->brand->instructions, JSON_THROW_ON_ERROR),
            'logo'         => $logo === null ? null : base64_encode($logo),
            'occurred_at'  => gmdate('c'),
        ];
        $this->database->insert(
            "INSERT INTO apollo_reservation_voucher_settings
                (revision, company, instructions, logo, occurred_at, operator_id, operation_id, fingerprint, actor_user_id, actor_membership_id)
             VALUES (?, ?, ?, decode(?, 'base64'), ?, ?, ?, ?, ?, ?)",
            [...array_values($values), $actor->operatorId, $command->operationId, $command->fingerprint(), $actor->userId, $actor->membershipId],
        );

        return $this->settings((object) $values);
    }

    public function history(string $operator, int $page): array
    {
        // One more row than shown: it is also the previous revision of the last one.
        $rows = $this->database->table('apollo_reservation_voucher_settings')->where('operator_id', $operator)->orderByDesc('revision')
            ->offset(($page - 1) * Reservations::PAGE_SIZE)->limit(Reservations::PAGE_SIZE + 1)
            ->selectRaw("revision, operation_id, actor_user_id, occurred_at, company, instructions, encode(sha256(logo), 'hex') AS logo_fingerprint")
            ->get()->all();
        $data = [];
        foreach (array_slice($rows, 0, Reservations::PAGE_SIZE) as $index => $row) {
            $data[] = [
                'operation_id'  => $row->operation_id,
                'actor_user_id' => (int) $row->actor_user_id,
                'before'        => isset($rows[$index + 1]) ? $this->snapshot($rows[$index + 1]) : null,
                'after'         => $this->snapshot($row),
                'occurred_at'   => self::instant($row->occurred_at),
            ];
        }

        return ['data' => $data, 'page' => $page, 'has_more' => $page < Reservations::MAX_PAGE && count($rows) > Reservations::PAGE_SIZE];
    }

    private function rows(string $operator): Builder
    {
        return $this->database->table('apollo_reservation_voucher_settings')->where('operator_id', $operator)
            ->selectRaw("revision, company, instructions, encode(logo, 'base64') AS logo, occurred_at, fingerprint, actor_user_id, actor_membership_id");
    }

    /** @return array{revision: int, brand: VoucherBrand, logo: ?string, saved_at: string} */
    private function settings(stdClass $row): array
    {
        return [
            'revision' => (int) $row->revision,
            'brand'    => self::brand($row),
            'logo'     => $row->logo === null ? null : (string) base64_decode($row->logo),
            'saved_at' => self::instant($row->occurred_at),
        ];
    }

    /** @return array<string, mixed> */
    private function snapshot(stdClass $row): array
    {
        $brand = self::brand($row);

        return [
            'revision'         => (int) $row->revision,
            'company'          => $brand->company,
            'instructions'     => $brand->instructions,
            'logo_fingerprint' => $row->logo_fingerprint,
        ];
    }

    private static function brand(stdClass $row): VoucherBrand
    {
        $company = json_decode($row->company, true, flags: JSON_THROW_ON_ERROR);
        $instructions = json_decode($row->instructions, true, flags: JSON_THROW_ON_ERROR);

        // PostgreSQL does not keep the order of the keys, which is part of the content of a voucher.
        return new VoucherBrand(
            array_replace(array_intersect_key(VoucherBrand::COMPANY, $company), $company),
            ['transfer' => $instructions['transfer'], 'excursion' => $instructions['excursion']],
        );
    }

    private static function instant(string $value): string
    {
        return (new DateTimeImmutable($value))->setTimezone(new DateTimeZone('UTC'))->format('c');
    }
}
