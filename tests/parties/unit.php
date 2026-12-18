<?php

declare(strict_types=1);

use Apollo\Parties\Application\PartyCommand;
use Apollo\Parties\Domain\Partner;
use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Parties\Domain\PartyProfile;

require dirname(__DIR__).'/identity/support.php';
$loader->addPsr4('Apollo\\Parties\\', $root.'/modules/Apollo/Parties/src');

$company = new Partner(7, 'company', null, false, [], 'version');
$child = new Partner(8, 'individual', 7, false, [], 'version');
check($company->fits(PartyKind::Agency, null) && $company->fits(PartyKind::Supplier, null), 'One company may have both profiles.');
check($child->fits(PartyKind::Contact, 7) && ! $child->fits(PartyKind::Contact, 9) && ! $child->fits(PartyKind::Agency, null),
    'An individual stays attached to its canonical parent.');
check(! in_array('sales.view', PartyKind::Supplier->readCapabilities(), true) &&
    PartyKind::Supplier->readCapabilities() === ['reservations.view', 'reservations.write', 'operations.view', 'operations.dispatch', 'finance.view', 'configuration.manage'] &&
    PartyKind::Supplier->createCapabilities() === ['operations.dispatch', 'configuration.manage'] &&
    PartyKind::Supplier->reviseCapabilities() === ['reservations.write', 'operations.dispatch', 'configuration.manage'] &&
    PartyKind::Supplier->activationCapabilities() === ['operations.dispatch', 'configuration.manage'],
    'Supplier permissions grant Reservations read/edit and Operations full lifecycle without Sales.');
check(! in_array('operations.view', PartyKind::Agency->readCapabilities(), true) &&
    PartyKind::Agency->readCapabilities() === PartyKind::Contact->readCapabilities() &&
    PartyKind::Agency->createCapabilities() === ['configuration.manage'] &&
    PartyKind::Agency->reviseCapabilities() === ['configuration.manage'] &&
    PartyKind::Agency->activationCapabilities() === ['configuration.manage'], 'Agencies and contacts keep configuration-only writes.');

$details = new PartnerDetails('Company', '10-2 0', 'synthetic@example.invalid', null);
check($details->taxId === '1020' && PartnerDetails::normalizeTaxId('1-01-12345-6') === '101123456' &&
    PartnerDetails::normalizeTaxId(null) === null && ! array_key_exists('tax_id', $details->fields(PartyKind::Contact)),
    'Tax identity belongs to company updates.');
fails(fn () => new PartnerDetails(' ', null, null, null), InvalidArgumentException::class);
fails(fn () => new PartnerDetails('Synthetic', '--', null, null), InvalidArgumentException::class);
$supplier = new PartyProfile(PartyKind::Supplier, 'profile', 7, null, true, 1, null, ['excursion', 'transport']);
check(! isset($supplier->snapshot()['email']) && $supplier->snapshot()['partner_id'] === 7, 'Snapshots contain only the tourism profile.');
fails(fn () => new PartyProfile(PartyKind::Supplier, 'profile', 7, null, true, 1, null, []), InvalidArgumentException::class);
fails(fn () => new PartyProfile(PartyKind::Supplier, 'profile', 7, null, true, 1, null, ['excursion', 'excursion']), InvalidArgumentException::class);
fails(fn () => new PartyProfile(PartyKind::Agency, 'profile', 7, null, true, 1, 'other', []), InvalidArgumentException::class);
fails(fn () => new PartyProfile(PartyKind::Contact, 'profile', 8, null, true, 1, null, []), InvalidArgumentException::class);

$first = new PartyCommand(PartyKind::Agency, null, 'target', 'operation', 0, true, 'required', [], null, $details, null);
$same = new PartyCommand(PartyKind::Agency, null, 'target', 'operation', 0, true, 'required', [], null,
    new PartnerDetails('Company', '1020', 'synthetic@example.invalid', null), null);
$different = new PartyCommand(PartyKind::Agency, null, 'target', 'operation', 0, true, 'optional', [], null, $details, null);
check($first->fingerprint() === $same->fingerprint() && $first->fingerprint() !== $different->fingerprint(),
    'The fingerprint is based on normalized command intent.');
echo "Apollo parties domain and command intent verified\n";
