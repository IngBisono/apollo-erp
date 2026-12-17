<?php

declare(strict_types=1);

namespace Apollo\Identity\Contracts;

interface OperatorCatalogAccess
{
    /**
     * Resolves the authenticated request and its selected membership for operator-wide catalog data.
     *
     * @param  non-empty-list<string>  $capabilities
     *
     * @throws AccessDenied
     */
    public function authorizeAny(array $capabilities): AuthorizedActor;
}
