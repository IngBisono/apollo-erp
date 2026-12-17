<?php

declare(strict_types=1);

namespace Apollo\Catalog\Domain;

enum CatalogResource: string
{
    case Zone = 'zones';
    case Place = 'places';
}
