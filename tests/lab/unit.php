<?php

declare(strict_types=1);

use Apollo\Lab\Application\ZoneRepository;
use Apollo\Lab\Application\Zones;
use Apollo\Lab\Domain\Zone;
use Apollo\Lab\Domain\ZoneInput;
use Apollo\Lab\Interfaces\ZoneHttp;
use Illuminate\Http\Request;

require __DIR__.'/support.php';

$double = new class implements ZoneRepository
{
    public array $saved = [];

    public bool $unavailable = false;

    public function page(int $page): array
    {
        if ($this->unavailable) {
            throw new RuntimeException('Synthetic private diagnostic');
        }

        return ['data' => array_values($this->saved), 'page' => $page, 'total' => count($this->saved)];
    }

    public function create(ZoneInput $input): Zone
    {
        return $this->saved['unit'] = new Zone('unit', $input->code, $input->name, 1);
    }

    public function update(string $id, int $version, ZoneInput $input): Zone
    {
        return $this->saved[$id] = new Zone($id, $input->code, $input->name, $version + 1);
    }
};
$zones = new Zones($double);
check($zones->create('UNIT', 'Zona sintética')->version === 1, 'Create through repository double');
check($zones->update('unit', 1, 'UNIT', 'Zona modificada')->version === 2, 'Update through repository double');
check($zones->list(1)['data'][0]->name === 'Zona modificada', 'List through repository double');
foreach ([['a', 'Demo'], ['AA', ' Demo'], ['AA', "Demo\u{00A0}"], ['AA', 'x'], ['AA', str_repeat('😀', 41)]] as [$code, $name]) {
    fails(fn () => $zones->create($code, $name), InvalidArgumentException::class);
}
fails(fn () => $zones->list(0), InvalidArgumentException::class);
fails(fn () => $zones->list(101), InvalidArgumentException::class);
fails(fn () => $zones->update('unit', 0, 'UNIT', 'Demo'), InvalidArgumentException::class);
check(count($double->saved) === 1, 'Invalid input never reaches persistence');
fails(fn () => $zones->update('unit', 9007199254740991, 'UNIT', 'Demo'), InvalidArgumentException::class);
check($zones->create('UNICODE', '😀')->name === '😀', 'One supplementary character occupies two UTF-16 units');
$handler = new ZoneHttp($zones, 'http://127.0.0.1:4173');
$request = Request::create('http://127.0.0.1:4180/api/lab/v1/zones', 'GET', server: [
    'REMOTE_ADDR' => '127.0.0.1', 'HTTP_X_APOLLO_LAB' => '1',
]);
check($handler->handle($request)->getStatusCode() === 200, 'HTTP adapter accepts the same repository double');
$double->unavailable = true;
$response = $handler->handle($request);
check($response->getStatusCode() === 500, 'Internal failure maps to safe response');
check(! str_contains($response->getContent(), 'Synthetic private diagnostic'), 'Private diagnostics are not returned');
echo "Apollo lab domain tests passed\n";
