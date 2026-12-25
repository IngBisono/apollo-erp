<?php

declare(strict_types=1);

namespace Apollo\Reservations\Contracts;

/** Company details and logo that the documents of an operator print today. */
interface CompanyDetails
{
    /**
     * It checks no permission: the document being printed has its own.
     *
     * @return array{
     *     company: array{trade_name: string, legal_name: string, tax_id: string, address: string, phone: string, email: string, website: string},
     *     logo: ?string
     * } Missing optional details are empty strings. The logo is a PNG in bytes.
     */
    public function of(string $operator): array;
}
