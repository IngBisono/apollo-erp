<?php

declare(strict_types=1);

namespace Apollo\Reservations\Domain;

/** Search criteria offered by the reservation list. A new criterion is a new case plus its resolution and store condition. */
enum SearchCriterion: string
{
    case Code = 'code';
    case Holder = 'holder';
    case Origin = 'origin';
    case Destination = 'destination';
    case OriginDestination = 'origin_destination';
    case Agency = 'agency';
    case AgencyReference = 'agency_reference';
    /** Agency contact or internal representative credited with the sale. */
    case SalesContact = 'sales_contact';
}
