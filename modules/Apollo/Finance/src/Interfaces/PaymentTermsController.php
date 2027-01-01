<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\FinanceOperation;
use Apollo\Finance\Application\PaymentTerms;
use Apollo\Finance\Application\PaymentTermsCommand;
use Apollo\Finance\Domain\FinanceText;
use Apollo\Finance\Domain\PaymentTermsDraft;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use InvalidArgumentException;
use stdClass;

final readonly class PaymentTermsController
{
    use HandlesFinanceRequests;

    private const MAX_BYTES = 65536;

    public function __construct(private PaymentTerms $terms) {}

    public function show(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $this->query($request, []);

            return ['data' => $this->terms->show()];
        });
    }

    public function save(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $input = $this->body($request, [
                'operation_id'      => $this->idRules(),
                'expected_revision' => ['required', 'integer:strict', 'between:0,'.FinanceOperation::MAX_REVISION],
                'default_days'      => ['present', 'nullable', 'integer:strict', 'between:'.PaymentTermsDraft::MIN_DAYS.','.PaymentTermsDraft::MAX_DAYS],
                'agencies'          => ['present', 'array', 'list', 'max:'.PaymentTermsDraft::MAX_AGENCIES],
            ], self::MAX_BYTES);

            $agencies = [];
            foreach ($input['agencies'] as $entry) {
                if (! $entry instanceof stdClass) {
                    throw new InvalidArgumentException('Invalid agency payment term.');
                }
                $fields = (array) $entry;
                if (count($fields) !== 2 || ! array_key_exists('agency_id', $fields) || ! array_key_exists('days', $fields)) {
                    throw new InvalidArgumentException('Invalid agency payment term.');
                }
                if (! is_string($fields['agency_id']) || ! FinanceText::isId($fields['agency_id'])
                    || ! is_int($fields['days']) || $fields['days'] < PaymentTermsDraft::MIN_DAYS || $fields['days'] > PaymentTermsDraft::MAX_DAYS) {
                    throw new InvalidArgumentException('Invalid agency payment term.');
                }
                $agencies[] = [
                    'agency_id' => $fields['agency_id'],
                    'days'      => $fields['days'],
                ];
            }

            return ['data' => $this->terms->save(new PaymentTermsCommand(
                $input['operation_id'],
                $input['expected_revision'],
                new PaymentTermsDraft($input['default_days'], $agencies),
            ))];
        });
    }

    public function history(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, $this->pageRules());

            return $this->terms->history((int) ($params['page'] ?? 1));
        });
    }
}
