<?php

declare(strict_types=1);

namespace Apollo\Reservations\Infrastructure;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Reservations\Application\VoucherIssueCommand;
use Apollo\Reservations\Application\VoucherIssueStore;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresVoucherIssueStore implements VoucherIssueStore
{
    private const COLUMNS = ['operation_id', 'reservation_id', 'revision', 'actor_user_id', 'actor_membership_id', 'issued_at'];

    public function __construct(private ConnectionInterface $database) {}

    public function lockReservation(string $operator, string $reservationId): void
    {
        $this->database->table('apollo_reservations')->where('operator_id', $operator)->where('id', $reservationId)
            ->lockForUpdate()->first(['id']);
    }

    public function find(string $operator, string $id): ?array
    {
        return $this->issue($this->issues($operator)->where('operation_id', $id)->first(self::COLUMNS));
    }

    public function requested(string $operator, string $operationId): ?array
    {
        $request = $this->database->table('apollo_reservation_voucher_requests')->where('operator_id', $operator)
            ->where('operation_id', $operationId)->first(['issue_id', 'actor_user_id', 'actor_membership_id']);

        return $request === null ? null : [
            'issue'               => $this->issue($this->issues($operator)->where('operation_id', $request->issue_id)->firstOrFail(self::COLUMNS)),
            'actor_user_id'       => (int) $request->actor_user_id,
            'actor_membership_id' => $request->actor_membership_id,
        ];
    }

    public function addRequest(AuthorizedActor $actor, string $operationId, string $issueId): void
    {
        $this->database->table('apollo_reservation_voucher_requests')->insert([
            'operator_id'         => $actor->operatorId,
            'operation_id'        => $operationId,
            'issue_id'            => $issueId,
            'actor_user_id'       => $actor->userId,
            'actor_membership_id' => $actor->membershipId,
            'requested_at'        => gmdate('c'),
        ]);
    }

    public function sameContent(string $operator, string $reservationId, string $fingerprint): ?array
    {
        return $this->issue($this->issues($operator)->where('reservation_id', $reservationId)
            ->where('fingerprint', $fingerprint)->first(self::COLUMNS));
    }

    public function add(AuthorizedActor $actor, VoucherIssueCommand $command, string $fingerprint, array $content, string $pdf): array
    {
        $values = [
            'operation_id'        => $command->operationId,
            'reservation_id'      => $command->reservationId,
            'revision'            => $command->expectedRevision,
            'actor_user_id'       => $actor->userId,
            'actor_membership_id' => $actor->membershipId,
            'issued_at'           => gmdate('c'),
        ];
        $this->database->insert(
            "INSERT INTO apollo_reservation_voucher_issues
                (operation_id, reservation_id, revision, actor_user_id, actor_membership_id, issued_at, operator_id, fingerprint, content, pdf)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, decode(?, 'base64'))",
            [...array_values($values), $actor->operatorId, $fingerprint, json_encode($content, JSON_THROW_ON_ERROR), base64_encode($pdf)],
        );

        return $this->issue((object) $values);
    }

    public function pdf(string $operator, string $id): string
    {
        $row = $this->issues($operator)->where('operation_id', $id)->selectRaw("encode(pdf, 'base64') AS pdf")->firstOrFail();

        return (string) base64_decode((string) $row->pdf);
    }

    /** @return ($row is null ? null : array{id: string, reservation_id: string, revision: int, actor_user_id: int, actor_membership_id: string, issued_at: string}) */
    private function issue(?stdClass $row): ?array
    {
        return $row === null ? null : [
            'id'                  => $row->operation_id,
            'reservation_id'      => $row->reservation_id,
            'revision'            => (int) $row->revision,
            'actor_user_id'       => (int) $row->actor_user_id,
            'actor_membership_id' => $row->actor_membership_id,
            'issued_at'           => (new DateTimeImmutable($row->issued_at))->setTimezone(new DateTimeZone('UTC'))->format('c'),
        ];
    }

    private function issues(string $operator): Builder
    {
        return $this->database->table('apollo_reservation_voucher_issues')->where('operator_id', $operator);
    }
}
