<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use DateTimeImmutable;
use DateTimeZone;

/** The last request about a record, with the entry that it posted if somebody approved it. */
final class SecondPersonRequest
{
    /** One column with the request. The one that was not rejected comes first: there is never more than one. */
    public static function select(string $kind, string $record): string
    {
        return <<<SQL
            (SELECT to_jsonb(p) FROM apollo_finance_approvals p WHERE p.operator_id = {$record}.operator_id AND p.kind = '{$kind}' AND p.subject_id = {$record}.id
                ORDER BY p.status = 'rejected', p.requested_at DESC, p.id LIMIT 1) AS {$kind}
            SQL;
    }

    /** @return ?array<string, mixed> */
    public static function read(?string $request, ?string $entryId = null, ?string $number = null, ?string $date = null): ?array
    {
        if ($request === null) {
            return null;
        }
        $row = json_decode($request, true, flags: JSON_THROW_ON_ERROR);

        return [
            'status'               => $row['status'], 'reason' => $row['reason'], 'approval_id' => $row['id'], 'approval_revision' => $row['revision'],
            'requested_by_user_id' => $row['requested_by_user_id'], 'requested_at' => self::utc($row['requested_at']),
            'decided_by_user_id'   => $row['decided_by_user_id'], 'decided_at' => $row['decided_at'] === null ? null : self::utc($row['decided_at']),
            'entry_id'             => $entryId, 'number' => $number, 'entry_date' => $date,
        ];
    }

    public static function utc(string $instant): string
    {
        return (new DateTimeImmutable($instant))->setTimezone(new DateTimeZone('UTC'))->format('c');
    }
}
