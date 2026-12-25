<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure\Aureus;

use Illuminate\Support\Collection;
use Webkul\Support\Models\Company;
use Webkul\Support\Services\CompanyContext;

/** Pins AureusERP to the company of the operator, whatever companies its own user record allows. */
final class BoundCompanyContext extends CompanyContext
{
    public function __construct(private readonly int $companyId) {}

    /** Runs the work with the company pinned and always restores the previous context. */
    public static function during(int $companyId, callable $work): mixed
    {
        $previous = app(CompanyContext::class);
        app()->instance(CompanyContext::class, new self($companyId));
        try {
            return $work();
        } finally {
            app()->instance(CompanyContext::class, $previous);
        }
    }

    public function bypassed(): bool
    {
        return false;
    }

    /**
     * Apollo already authorized the operator. Without this, a user whose AureusERP record does not list the company
     * cannot read its currency. Records stay limited to the pinned company, because nothing is bypassed.
     */
    public function seesAllCompanies(): bool
    {
        return true;
    }

    public function allowedCompanies(): Collection
    {
        return Company::query()->whereKey($this->companyId)->get();
    }

    public function allowedIds(): array
    {
        return [$this->companyId];
    }

    public function defaultId(): int
    {
        return $this->companyId;
    }

    public function activeIds(): array
    {
        return [$this->companyId];
    }
}
