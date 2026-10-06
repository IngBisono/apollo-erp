<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Domain\AdditionalPackage;
use Apollo\Identity\Domain\Membership;
use Apollo\Identity\Domain\WorkProfile;
use DateTimeImmutable;
use DateTimeZone;

final class MembershipRecord
{
    public static function hydrate(object $row): ?Membership
    {
        $profile = WorkProfile::tryFrom($row->profile);
        $additional = $row->additional_package === null ? null : AdditionalPackage::tryFrom($row->additional_package);
        if ($profile === null || ($row->additional_package !== null && ($additional === null || $profile !== WorkProfile::Reservations || (int) $row->package_version !== 1))) {
            return null;
        }

        return new Membership($row->id, (int) $row->user_id, $row->operator_id, $profile,
            (int) $row->package_version, (bool) $row->active, new DateTimeImmutable($row->starts_at, new DateTimeZone('UTC')),
            $row->ends_at === null ? null : new DateTimeImmutable($row->ends_at, new DateTimeZone('UTC')), $row->branch_id,
            $additional, (int) $row->revision);
    }
}
