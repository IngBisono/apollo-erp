<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

interface FinanceClock
{
    /** The business day in America/Santo_Domingo. */
    public function today(): BusinessDate;
}
