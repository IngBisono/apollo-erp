<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\PaymentTermsDraft;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Parties\Contracts\AgencyDirectory;
use InvalidArgumentException;

/** General and per-agency payment terms for customer invoices. */
final readonly class PaymentTerms
{
    private const WRITE = ['finance.receivable'];

    public function __construct(
        private FinanceOperations $operations,
        private PaymentTermStore $store,
        private AgencyDirectory $agencies,
        private ActorNames $actors,
    ) {}

    /** @return array<string, mixed> Revision 0 means no payment terms have been saved yet. */
    public function show(): array
    {
        $operator = $this->operations->reader()->operatorId;

        return $this->view($operator, $this->store->current($operator) ?? [
            'revision'     => 0,
            'default_days' => null,
            'agencies'     => [],
            'saved_at'     => null,
        ]);
    }

    /** @return array<string, mixed> */
    public function save(PaymentTermsCommand $command): array
    {
        $actor = $this->authorizeWrite();
        $operator = $actor->operatorId;

        // One lock for the operator: two people saving at once cannot both start from the same revision.
        return $this->store->atomic($operator, function () use ($actor, $operator, $command): array {
            if ($actor != $this->authorizeWrite()) {
                throw new AccessDenied;
            }
            $previous = $this->store->saved($operator, $command->operationId);
            if ($previous !== null) {
                if (! hash_equals($previous['fingerprint'], $command->fingerprint())
                    || $previous['actor_user_id'] !== $actor->userId
                    || $previous['actor_membership_id'] !== $actor->membershipId) {
                    throw new FinanceConflict;
                }

                return $this->view($operator, $previous['settings']);
            }
            $current = $this->store->current($operator);
            if (($current['revision'] ?? 0) !== $command->expectedRevision) {
                throw new FinanceConflict;
            }
            $existing = array_column($current['agencies'] ?? [], 'days', 'agency_id');
            foreach ($command->draft->agencies as ['agency_id' => $agencyId, 'days' => $days]) {
                $agency = $this->agencies->agency($operator, $agencyId) ?? throw new FinanceNotFound;
                // A deactivated agency can be kept unchanged or removed, never added or changed.
                if (! $agency['available'] && (! array_key_exists($agencyId, $existing) || $existing[$agencyId] !== $days)) {
                    throw new InvalidArgumentException('Agency is unavailable.');
                }
            }

            return $this->view($operator, $this->store->add($actor, $command));
        });
    }

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function history(int $page): array
    {
        $operator = $this->operations->reader()->operatorId;
        $result = $this->store->history($operator, $page);
        $actorIds = array_values(array_unique(array_column($result['data'], 'actor_user_id')));
        $names = $this->actors->lookup($actorIds);
        $agencyIds = [];
        foreach ($result['data'] as $change) {
            foreach (['before', 'after'] as $side) {
                if ($change[$side] !== null) {
                    foreach ($change[$side]['agencies'] as $entry) {
                        $agencyIds[$entry['agency_id']] = true;
                    }
                }
            }
        }
        $agencyNames = $this->agencies->agencyNames($operator, array_keys($agencyIds));
        $enrichSnapshot = static fn (?array $snapshot): ?array => $snapshot === null ? null : [
            ...$snapshot,
            'agencies' => array_map(static fn (array $entry): array => [
                'agency_id'   => $entry['agency_id'],
                'agency_name' => $agencyNames[$entry['agency_id']] ?? null,
                'days'        => $entry['days'],
            ], $snapshot['agencies']),
        ];
        $result['data'] = array_map(static fn (array $change): array => [
            ...$change,
            'before'     => $enrichSnapshot($change['before']),
            'after'      => $enrichSnapshot($change['after']),
            'actor_name' => $names[$change['actor_user_id']] ?? null,
        ], $result['data']);

        return $result;
    }

    /** @return array{due_date: BusinessDate, days: int, missing: bool} */
    public function resolveForInvoice(string $operator, BusinessDate $invoiceDate, ?string $agencyId, bool $hold = false): array
    {
        if ($hold) {
            $this->store->hold($operator);
        }
        $current = $this->store->current($operator);
        $draft = new PaymentTermsDraft($current['default_days'] ?? null, $current['agencies'] ?? []);

        return $draft->dueDate($invoiceDate, $agencyId);
    }

    private function authorizeWrite(): AuthorizedActor
    {
        $actor = $this->operations->reader(self::WRITE);
        if ($actor->branchId !== null) {
            throw new AccessDenied;
        }

        return $actor;
    }

    /** @param array{revision: int, default_days: ?int, agencies: list<array{agency_id: string, days: int}>, saved_at: ?string} $settings @return array<string, mixed> */
    private function view(string $operator, array $settings): array
    {
        $names = $this->agencies->agencyNames($operator, array_column($settings['agencies'], 'agency_id'));

        return [
            'revision'     => $settings['revision'],
            'default_days' => $settings['default_days'],
            'agencies'     => array_map(static fn (array $entry): array => [
                'agency_id'   => $entry['agency_id'],
                'agency_name' => $names[$entry['agency_id']] ?? null,
                'days'        => $entry['days'],
            ], $settings['agencies']),
            'saved_at' => $settings['saved_at'],
        ];
    }
}
