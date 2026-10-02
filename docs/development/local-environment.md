# Entorno local reproducible de Apollo

## Alcance

Esta linea base prepara Git, Node, PHP, Composer y GitHub sin iniciar modulos de negocio. AureusERP no se copia todavia dentro de Apollo: el commit aprobado se conserva como upstream inmutable y su importacion se hara en un cambio separado, revisable y con su lock remediado.

## Versiones fijadas

| Herramienta | Version | Ubicacion local validada |
| --- | --- | --- |
| Git | instalada previamente | disponible en `PATH`; `core.longpaths=true` |
| Node.js | `22.23.3` | `%LOCALAPPDATA%\ApolloTools\node-v22.23.3-win-x64` |
| npm | `10.9.9` | incluida con Node.js |
| PHP | `8.3.35` NTS x64 | `%LOCALAPPDATA%\ApolloTools\php-8.3.35` |
| Composer | `2.10.3` | `%LOCALAPPDATA%\ApolloTools\composer` |
| GitHub CLI | `2.102.0` | `%LOCALAPPDATA%\ApolloTools\gh-2.102.0\bin` |
| Docker Desktop | `4.80.0` detectada | pendiente de habilitar el hipervisor de Windows |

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
- Politica: pin inmutable; plugins/adaptadores de Apollo; ningun parche al nucleo sin ADR.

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

El diff reproducible resultante se conserva en `patches/aureuserp/070cacc4-composer-security.patch`. Antes de aplicarlo, comprobar que el checkout sigue exactamente en el commit aprobado:

```powershell
git rev-parse HEAD
git apply --check ..\..\patches\aureuserp\070cacc4-composer-security.patch
git apply ..\..\patches\aureuserp\070cacc4-composer-security.patch
```

El resultado observado fue Laravel `13.31.0`, cero avisos de produccion y solamente dos advertencias PSR-4 de `TableViewFactory` heredadas de upstream. La importacion futura de AureusERP debe incorporar este lock minimo mediante un commit independiente y volver a ejecutar toda la suite; no debe copiar el lock vulnerable original ni la actualizacion amplia de 40 paquetes que se descarto.

## Docker y PostgreSQL 16

Docker Desktop esta instalado, pero el motor Linux no puede iniciar todavia. La evidencia actual separa la causa:

- la virtualizacion de firmware, VM Monitor Mode Extensions y SLAT estan habilitadas;
- Windows no tiene un hipervisor activo (`HypervisorPresent=False`);
- WSL2 devuelve `HCS_E_HYPERV_NOT_INSTALLED`;
- iniciar `com.docker.service` y consultar/activar caracteristicas de Windows requieren una terminal elevada.

Por tanto no se necesita cambiar BIOS. El paso restante exige privilegios de administrador y un reinicio. En **Windows Terminal o PowerShell como administrador**:

```powershell
wsl --install --no-distribution
bcdedit /set hypervisorlaunchtype auto
Restart-Computer
```

Despues del reinicio, iniciar Docker Desktop y ejecutar desde una terminal normal:

```powershell
wsl --status
docker version
docker info
docker run --rm postgres:16-alpine postgres --version
```

La verificacion de readiness no se considera completa solo porque el CLI responda. Debe levantar una instancia desechable, esperar `pg_isready` y eliminarla:

```powershell
docker run --detach --name apollo-postgres-readiness -e POSTGRES_PASSWORD=apollo-local-only -p 127.0.0.1::5432 postgres:16-alpine
docker exec apollo-postgres-readiness pg_isready -U postgres
docker rm --force apollo-postgres-readiness
```

La contrasena anterior es exclusivamente efimera y sintetica. No debe reutilizarse en desarrollo persistente ni produccion.

## GitHub

El remoto privado aprobado es `https://github.com/IngBisono/apollo-erp.git`. El navegador ya confirmo propietario `IngBisono` y visibilidad `Private`. El CLI fue instalado, pero cualquier autenticacion interactiva debe limitarse a esa cuenta y no guardar tokens dentro del repositorio.

## Criterio para iniciar construccion

Resolver Docker/PostgreSQL y volver a ejecutar los validadores de readiness. Hasta entonces el repositorio puede avanzar en decisiones, contratos y gobernanza, pero no se declara una linea base ejecutable completa ni se inicia funcionalidad de negocio.
