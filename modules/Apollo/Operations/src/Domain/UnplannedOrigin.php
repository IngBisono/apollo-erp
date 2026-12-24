<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

enum UnplannedOrigin: string
{
    case GoShow = 'go_show';
    case AgencyUrgent = 'agency_urgent';
}
