# Entorno local reproducible de Apollo

## Alcance

Esta linea base prepara Git, Node, PHP, Composer y GitHub. APOLLO-011 ya materializa AureusERP en `apps/core`, un checkout local ignorado, fijado al commit aprobado y con su lock remediado. La guia vigente para instalar y probar la extension Apollo es [core-foundation.md](core-foundation.md). No se han iniciado modulos de negocio.

## Versiones fijadas

| Herramienta | Version | Ubicacion local validada |
| --- | --- | --- |
| Git | instalada previamente | disponible en `PATH`; `core.longpaths=true` |
| Node.js | `22.23.3` | `%LOCALAPPDATA%\ApolloTools\node-v22.23.3-win-x64` |
| npm | `10.9.9` | incluida con Node.js |
| PHP | `8.3.35` NTS x64 | `%LOCALAPPDATA%\ApolloTools\php-8.3.35` |
| Composer | `2.10.3` | `%LOCALAPPDATA%\ApolloTools\composer` |
| GitHub CLI | `2.102.0` | `%LOCALAPPDATA%\ApolloTools\gh-2.102.0\bin` |
| Docker Desktop | `4.80.0` | motor Linux `29.6.1` validado en contexto `desktop-linux` |

`.node-version` es la fuente de verdad del runtime JavaScript. PHP y Composer se ejecutan desde rutas versionadas bajo `ApolloTools`; no dependen de una instalacion global no documentada.

## Integridad de los binarios descargados

| Artefacto | SHA-256 verificado |
| --- | --- |
| `node-v22.23.3-win-x64.zip` | `2b0ff57b049cda1bbcea2240eec20467018713c1efe1f7360c2681859b90ed71` |
| `php-8.3.35-nts-Win32-vs16-x64.zip` | `25a8e2ac9ff30f1d768d1447c09a600617fa6e6082729f6e95f008b59c91fe45` |
| `composer.phar` | `7a2d379d5b8ffdaa028580ef26494c36d2feef4b178d3dd1473a4dbc5e17c8d6` |
| `gh_2.102.0_windows_amd64.zip` | `ae64e556ecc240b200f7eba60d550e4bb60d78e860e69dd88c449405b86067f4` |

Las claves publicas oficiales de Composer para tags y snapshots quedaron instaladas en el directorio de Composer. `composer diagnose` valido firmas, conectividad HTTPS, version y auditoria de vulnerabilidades.

## PHP habilitado

El `php.ini` local fija `date.timezone=America/Santo_Domingo` y habilita las extensiones requeridas por el baseline: `curl`, `fileinfo`, `gd`, `intl`, `mbstring`, `openssl`, `pdo_pgsql`, `pdo_sqlite`, `pgsql`, `sodium`, `sqlite3` y `zip`. `bcmath` esta disponible en el binario.

Comprobacion:

```powershell
php --version
php -r "foreach (['bcmath','pdo_pgsql','pdo_sqlite','sodium'] as $extension) { if (!extension_loaded($extension)) { throw new RuntimeException($extension); } } echo 'PHP_EXTENSIONS_OK';"
composer --version
composer diagnose
node --version
npm --version
gh --version
```

Una terminal abierta antes de cambiar el `PATH` puede no ver las nuevas herramientas. Abrir una terminal nueva o usar las rutas absolutas anteriores evita esa ambiguedad.

## Linea base de AureusERP

- Upstream: `https://github.com/aureuserp/aureuserp.git`
- Commit aprobado: `070cacc4ec39939ac3ddbf3f62cbad8bbd0000a9`
- Politica: pin inmutable; plugins/adaptadores de Apollo; toda excepción de composición requiere ADR y diff exacto.

El lock de produccion del commit upstream presento tres avisos: dos en `league/commonmark 2.10.1` (incluido un DoS de severidad alta) y uno en `maatwebsite/excel 3.1.69` (`CVE-2026-84374`, severidad alta). En un worktree desechable se probo una remediacion minima que modifica solo `composer.lock`:

- `league/commonmark` de `2.10.1` a `2.10.3`;
- `maatwebsite/excel` de `3.1.69` a `3.1.70`.

La secuencia validada, despues de revisar `composer.json`, `allow-plugins` y el plugin MIT `wikimedia/composer-merge-plugin`, fue:

```powershell
composer update league/commonmark maatwebsite/excel --minimal-changes --patch-only --no-install --no-scripts --no-interaction
composer install --no-dev --no-scripts --no-interaction
composer audit --locked --no-dev --no-interaction
php artisan --version
```

ADR-0018 añadió a esa remediación la exclusión temporal de `aureuserp/nativephp-remote`, `nativephp/mobile`, sus diez dependencias exclusivamente transitivas y el registro de `BarcodeServiceProvider`. El diff combinado y reproducible se conserva en `patches/aureuserp/070cacc4-apollo-composition.patch`. Antes de aplicarlo, comprobar que el checkout sigue exactamente en el commit aprobado:

```powershell
git rev-parse HEAD
git apply --check ..\..\patches\aureuserp\070cacc4-apollo-composition.patch
git apply ..\..\patches\aureuserp\070cacc4-apollo-composition.patch
```

El resultado observado fue Laravel `13.31.0` y dos advertencias PSR-4 de `TableViewFactory` heredadas de upstream. El instalador verifica el diff completo: conserva las dos actualizaciones de seguridad originales, excluye el flujo móvil fuera del MVP y, mediante ADR-0019, actualiza exclusivamente la familia Filament a v5.8.3 tras el aviso CVE-2026-104181. No incorpora la actualización amplia de 40 paquetes que se descartó. La auditoría se vuelve a ejecutar en cada CI: un resultado anterior sin avisos no certifica el estado futuro. Con dependencias de desarrollo también aparecen advertencias PSR-4 de helpers de pruebas upstream; véase la matriz de adopción para sus límites.

## Docker y PostgreSQL 16

El bloqueo inicial del hipervisor fue resuelto por el propietario. La comprobacion posterior valido WSL2, Docker Desktop `4.80.0`, el contexto `desktop-linux` y el motor Linux `29.6.1`:

```powershell
wsl --status
docker version
docker info
```

La verificacion de readiness levanta una instancia desechable sin publicar puertos, espera `pg_isready`, comprueba que la version mayor sea PostgreSQL 16 y elimina el contenedor en un bloque de limpieza aunque la prueba falle:

```powershell
node .unlazy\apollo-baseline-readiness-20261002\verify-docker.mjs
```

La contrasena usada por el script es exclusivamente efimera y sintetica. No debe reutilizarse en desarrollo persistente ni produccion. La ejecucion del 2026-10-02 finalizo con `docker and postgresql verified` y no dejo el contenedor temporal activo.

## GitHub

El remoto privado aprobado es `https://github.com/IngBisono/apollo-erp.git`. El navegador ya confirmo propietario `IngBisono` y visibilidad `Private`. El CLI fue instalado, pero cualquier autenticacion interactiva debe limitarse a esa cuenta y no guardar tokens dentro del repositorio.

## Criterio para iniciar construccion

La linea base local de Git, Node, PHP, Composer, Docker y PostgreSQL esta verificada. Esto elimina el bloqueo del entorno, pero no inicia por si solo funcionalidad de negocio: la construccion debe comenzar mediante una peticion explicita, con los contratos y gates de la fase correspondiente.
