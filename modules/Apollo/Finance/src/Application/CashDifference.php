<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Identity\Contracts\AuthorizedActor;

/** Posts what was left over or missing in a count when a second person approves it, on the day that was counted. */
final readonly class CashDifference implements ApprovedAction
{
    public const KIND = 'cash_difference';

    public function __construct(private CashClosingStore $store, private LastClosing $closings, private PostEntry $ledger) {}

    public function kind(): string
    {
        return self::KIND;
    }

    public function describe(string $operator, string $subjectId, int $subjectRevision): string
    {
        [$box, $closing] = $this->closings->hold($operator, $subjectId, $subjectRevision);
        if (! in_array($closing['difference_status'], ['unexplained', 'rejected'], true)) {
            throw new FinanceConflict('There is no difference left to explain.');
        }

        return sprintf('%s de caja · %s %s · %s · %s', self::name($closing), $box->currency, self::amount($closing), $box->branchId, $closing['closing_date']);
    }

    public function execute(AuthorizedActor $actor, string $operationId, array $approval): void
    {
        [$box, $closing] = $this->closings->hold($actor->operatorId, $approval['subject_id'], $approval['subject_revision']);
        $amount = self::amount($closing);
        $label = self::name($closing).' de caja del '.$closing['closing_date'];
        $entry = $this->ledger->post(FinanceOperation::derived($operationId, 'entry', 'posted', $closing['id'], 1, [])->operationId,
            new EntryDraft($box->role, BusinessDate::on($closing['closing_date']), $box->currency, $label, Cents::signed($closing['difference_amount']) > 0
                ? [EntryLine::debit($box->role, $amount, $label), EntryLine::credit(self::KIND, $amount, $label)]
                : [EntryLine::debit(self::KIND, $amount, $label), EntryLine::credit($box->role, $amount, $label)], $box->branchId), $closing['id']);
        $this->store->adjust($actor->operatorId, $closing['id'], ['approval_id' => $approval['id'], 'entry_id' => $entry['id'], 'adjusted_by_user_id' => $actor->userId, 'adjusted_at' => gmdate('c')]);
    }

    private static function name(array $closing): string
    {
        return Cents::signed($closing['difference_amount']) > 0 ? 'Sobrante' : 'Faltante';
    }

    private static function amount(array $closing): string
    {
        return Cents::format(abs(Cents::signed($closing['difference_amount'])));
    }
}
