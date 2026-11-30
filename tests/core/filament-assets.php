<?php

declare(strict_types=1);

use Filament\Support\Facades\FilamentAsset;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Filesystem\Filesystem;

function failAssetVerification(string $message): never
{
    fwrite(STDERR, $message.PHP_EOL);
    exit(1);
}

$core = dirname(__DIR__, 2).'/apps/core';
require $core.'/vendor/autoload.php';
$app = require $core.'/bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

$public = realpath(public_path());
$files = [];

foreach ([
    ...FilamentAsset::getAlpineComponents(),
    ...FilamentAsset::getScripts(),
    ...FilamentAsset::getStyles(),
    ...FilamentAsset::getThemes(),
] as $asset) {
    if (! $asset->isRemote()) {
        $files[$asset->getPublicPath()] = $asset->getPath();
    }
}

// Filament publishes each registered font directory, including its CSS and font subsets.
foreach (FilamentAsset::getFonts() as $font) {
    foreach ($app->make(Filesystem::class)->allFiles($font->getPath()) as $file) {
        if ($file->getExtension() !== 'js') {
            $files[$font->getPublicPath().DIRECTORY_SEPARATOR.$file->getFilename()] = $file->getPathname();
        }
    }
}

$repeater = collect(FilamentAsset::getAlpineComponents(['filament/forms']))
    ->first(fn ($asset) => $asset->getId() === 'repeater');
if ($repeater === null || $repeater->isRemote()) {
    failAssetVerification('Missing local Filament repeater registration');
}
$repeaterPath = $repeater->getPublicPath();

foreach ($files as $destination => $source) {
    $published = realpath($destination);
    if (! is_file($destination)) {
        failAssetVerification('Missing published Filament asset: '.$destination);
    }
    if (! str_starts_with($published, $public.DIRECTORY_SEPARATOR)) {
        failAssetVerification('Filament asset is outside the public directory: '.$destination);
    }
    if (! is_file($source) || hash_file('sha256', $source) !== hash_file('sha256', $published)) {
        failAssetVerification('Published Filament asset differs from its locked source: '.$destination);
    }
}

echo json_encode([
    'count'    => count($files),
    'repeater' => '/'.str_replace(DIRECTORY_SEPARATOR, '/', substr(realpath($repeaterPath), strlen($public) + 1)),
], JSON_THROW_ON_ERROR).PHP_EOL;
