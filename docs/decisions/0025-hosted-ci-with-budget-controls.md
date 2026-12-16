# ADR-0025 — CI en GitHub Actions con control de presupuesto

- Estado: Aceptado
- Fecha: 2026-11-29
- Referencia: issue #13

## Contexto

[ADR-0023](0023-local-validation-without-hosted-ci.md) trasladó las pruebas al equipo de desarrollo. GitHub había dejado de iniciar jobs con el mensaje «recent account payments have failed or your spending limit needs to be increased». El propietario aprueba reactivar Actions en el repositorio privado con su plan GitHub Pro y concentrar las suites largas en los runners hospedados.

## Decisión

- `ci.yml` ejecuta el árbol combinado de cada PR, incluidas las PR apiladas. Se activa al abrir, actualizar, reabrir o marcar una PR lista para revisión. `workflow_dispatch` con `full=true` ejecuta todos los jobs para CP3. La guía explica cómo elegir la revisión exacta. No hay ejecución por push a `main` ni cron en este workflow.
- `changes` clasifica el diff de tres puntos entre la base y el HEAD exactos del evento. La base Linux siempre se ejecuta. Los borradores omiten frontend, Core, legal y Windows, y el agregador falla con un mensaje explícito. Una actualización cancela ejecuciones anteriores del mismo PR o ref. Los locks, la composición y la infraestructura del CI activan todos los jobs.
- El ruleset de `main` conserva PR obligatoria, conversaciones resueltas, protección contra borrado y force-push y ausencia de bypass. El orquestador añade `ci-required` como único check requerido y exige ramas actualizadas. El agregador acepta jobs omitidos y falla ante fallo o cancelación. CODEOWNERS asigna revisión a `@IngBisono`; el ruleset mantiene desactivada la revisión obligatoria de propietarios para permitir que el único propietario integre sus PR.
- Core prepara una sola vez PHP, PostgreSQL 16 y Chromium. Las cachés guardan descargas de npm, distribuciones de Composer y binarios de Playwright, con claves basadas en los locks y, para Composer, el parche. Cada job reinstala desde los locks, comprueba la composición aprobada cuando usa Core y aprovisiona la revisión de Chromium resuelta por Playwright.
- Dependabot agrupa actualizaciones semanales de npm por directorio y de GitHub Actions por ecosistema, con grupos separados para seguridad. Cada PR pasa el mismo CI y revisión. La composición genera el lock de Composer fuera del árbol versionado, por lo que `composer-audit.yml` lo materializa, verifica y audita cada lunes a las 09:23 UTC y bajo demanda. Si una PR de Dependabot cambia un lock de npm, Legal falla hasta que el mantenedor regenere en esa rama, y revise, el SBOM y el inventario con `node scripts/frontend-sbom.mjs`, `node scripts/legal/collect-evidence.mjs` y `node scripts/legal-inventory.mjs --write`. El chequeo de procedencia no se relaja.

## Presupuesto

La unidad interna es un minuto Linux equivalente. Se reserva el doble para Windows como previsión conservadora del propietario. GitHub documenta el cómputo incluido de Pro como 18 USD mensuales, equivalentes a 3 000 minutos de Linux estándar a 0,006 USD/min. La tarifa publicada para Windows estándar es de 0,010 USD/min. GitHub redondea el tiempo de cada job al minuto superior. [Cupo del plan](https://docs.github.com/en/billing/reference/product-usage-included), [tarifas de runners](https://docs.github.com/en/billing/reference/actions-runner-pricing).

| Job | Duración estimada | Reserva por ejecución |
| --- | ---: | ---: |
| `changes` | <1 min | 1 min |
| `baseline-linux` | <1 min | 1 min |
| `baseline-windows` | ≈1 min para plataforma, 10–15 min con PHP y Core | 2 min para plataforma, 20–30 min con PHP y Core |
| `frontend` con E2E y catálogo Storybook | 3–6 min | 6 min |
| `core` | 15–19 min históricos | 20 min de referencia. La suite de aislamiento de API, sesiones y colas midió 5 min 47 s (347,17 s) en Windows con Docker y PostgreSQL 16. Pendiente medir este alcance en Actions. |
| `custody-build` | ~5–8 min (`485 s` locales) | 15 min de límite. Principales, systemd, compilación única release (`APOLLO_REQUIRE_VERIFIED_SOURCE=1`) y sanitizada, suites nativas y empaquetado con digest SHA-256. |
| `custody-journal` | ~14 min proyectados (`1 042 s` locales) | 20 min de límite. Descarga el artefacto release, verifica SHA-256 byte a byte y ejecuta `--custody-journal` con systemd y PostgreSQL 16. |
| `custody-adoption` (cuatro piernas) | Máximos de 24:54 / 28:32 para árbol nuevo y 13:22 / 7:57 para el camino in situ | Matriz por variante ELF y camino. Límites release de 37 / 22 min y sanitizado de 41 / 15 min. Cada pierna verifica el SHA-256 del ELF. La pierna release in situ incluye el checkpoint, la ventana y el primer arranque de ambos caminos. |
| `legal` | 1–2 min | 2 min |
| `ci-required` | <1 min | 1 min |
| `composer-audit` | 2–4 min | 4 min, 16–20 min/mes |

El catálogo Storybook (build y suite de navegador de las trece historias) midió unos 80 s en local (≈10 s de build y 72 s de pruebas), por lo que se reservan 2 min adicionales en `frontend`; el `timeout-minutes: 10` del job se mantiene.

El simulacro de respaldo y restauración de Core reutiliza la imagen PostgreSQL 16 y crea tres contenedores desechables para probar la migración del origen y dos escenarios de recuperación. Medir su duración en Actions antes de ajustar la reserva y la previsión mensual.

El job `custody` registra el tiempo real de compilación GCC, pruebas de los
ELF normal y sanitizado y empaquetado. El tiempo del fixture nativo se mide
por separado de la recuperación SQL.

El paso de compilación y pruebas del job `custody` mide por separado el
retiro de checkpoints históricos. El fixture aislado midió 1–9 s en Ubuntu 24.04 con systemd 255 como PID 1 y
cuentas desechables. La cifra excluye la compilación y la transición
integrada con PostgreSQL. La primera medición de este fixture en Actions
queda pendiente.

El job también cronometra por separado la importación offline y la publicación
de cachés con ambos ELF, la regeneración del checkpoint de adopción, la ventana
administrada y el diario con PostgreSQL.

El paso de principales de [ADR-0027](0027-installation-principals-and-custody.md)
midió unos 3 s en un contenedor Debian con Node 22.23.3 y PHP 8.3.35 para dos
instalaciones y las pruebas de ACL y caché. La cifra excluye la preparación de
la imagen y las pruebas unitarias de Node del paso. Medir el paso completo en
`ubuntu-24.04` y el total de custodia frente a su límite de 15 min.

El paso de unidades systemd del incremento 2 de ADR-0027 midió unos 2 min en un
contenedor Ubuntu 24.04 con systemd 255 como PID 1 (dos instalaciones, tres
esperas de parada de 30 s entre la ventana del descendiente, la variante sin
`SIGKILL` y el caso de reintentos). Está dentro de la previsión de 1,5 a 3 min.
Medir el paso real en `ubuntu-24.04` antes de ajustar la reserva.

Los jobs históricos de [Core, 15 min 18 s](https://github.com/IngBisono/apollo-erp/actions/runs/39982972841/job/120514779329), [Core, 18 min 46 s](https://github.com/IngBisono/apollo-erp/actions/runs/39984132153/job/120518777957) y [frontend, 1 min 59 s](https://github.com/IngBisono/apollo-erp/actions/runs/39983116533/job/120515269266) sirven de referencia. La [base histórica](https://github.com/IngBisono/apollo-erp/actions/runs/39984132295) midió 11 s en Linux y 57 s en Windows. [Legal midió 45 s](https://github.com/IngBisono/apollo-erp/actions/runs/39984132412/job/120518778575).

La salida `owner_policy` activa PHP, Core y las pruebas de política y entrega de recuperación del propietario en Windows cuando cambian sus implementaciones, contratos, adaptadores nativos, scripts o pruebas. También se activa con los cambios compartidos que seleccionan todos los jobs y con el despacho completo. Para los demás cambios que seleccionan Windows, el job ejecuta la suite de plataforma. Core incorpora además la entrega en Linux, la calidad del ejecutor y los flujos con PostgreSQL y HTTP reales. Las reservas de Core y Windows con PHP son provisionales hasta medir estas suites de recuperación en Actions.

Para 60–80 aperturas o actualizaciones de PR, se reservan 245–319 min/mes si solo cambia documentación y se incluye una ejecución completa de CP3 y cuatro o cinco auditorías semanales. Si las 60–80 ejecuciones activan todos los jobs, la previsión sube a 3 125–4 959 min/mes incluyendo CP3 y las auditorías. El cálculo estima cada ejecución completa en 51–61 minutos equivalentes (31 de los jobs Linux y 20–30 del job Windows con PHP) y cada revisión documental en 3. Las cifras incluyen los 2 min del catálogo Storybook en `frontend`. Las 32 variantes nuevas de la matriz de apariencia (soporte temporal) añaden capturas y axe dentro del paso de interfaz de `core`; se estiman en menos de 1 min y se mantienen en la reserva de 20 min de `core` hasta medirlas en Actions. Excluye otros repositorios, reintentos y desaceleraciones. Revisar consumo real después de las primeras ejecuciones. Mantener el presupuesto de Actions en 0 USD con detención del gasto como tope duro y habilitar avisos al 90 y 100 % de la asignación incluida. [Presupuestos de GitHub](https://docs.github.com/en/billing/how-tos/set-up-budgets).

## Runner Windows

`baseline-windows` usa siempre el runner hospedado `windows-2025`. Se evaluó registrar un runner propio en la laptop del propietario para ahorrar minutos, pero se descartó: `workflow_dispatch` se puede lanzar sobre cualquier rama con permiso de escritura, y restringirlo a revisiones revisadas exigiría controles fuera del workflow (grupos de runners y refs protegidas). Una VPS compartida con servicios de producción también se descartó.

## Consecuencias

Los filtros rápidos locales preceden el push. La validación de integración se acredita con la ejecución hospedada de la revisión exacta. La primera PR debe demostrar que se reanudó la ejecución facturable y que pasa la composición remediada por ADR-0024. Activar Actions y el ruleset corresponde al orquestador. La aceptación de M1 sigue requiriendo CP3 y sus evidencias funcionales.

## Enmienda: job `custody` separado de `core`

La ejecución de a91f705 agotó los 40 min del job `core` antes de su último paso (39,3 min consumidos) tras sumarse las suites de custodia. Los pasos de principales Linux, unidades systemd, compilación y pruebas del adaptador nativo (GCC, ASan, UBSan) y diario de custodia (unos 7–8 min medidos en el runner: 20 s, 113 s, 25 s y 282 s) pasan al job `custody`, que corre en paralelo con `core`, con la misma condición y la misma materialización del núcleo fijado, y `timeout-minutes: 15` (duración medida más un margen superior al 25 %). `core` queda en unos 32 min más su último paso, con `timeout-minutes: 45`. `ci-required` incluye `custody` y falla si solo uno de los dos jobs se omite, de modo que `custody` no puede quedar fuera en silencio cuando `core` aplica.

La integración del retiro de checkpoints (#169) midió 18 min 19 s en Docker
Desktop, con Ubuntu 24.04, systemd 255 y PostgreSQL 16. El total incluye la
preparación de Core y los pasos ejecutables del job. Excluye el aprovisionamiento
de herramientas y las acciones de caché y de subida del artefacto. El diario
consumió 14 min 43 s y el retiro, 7,1 s entre ambas variantes. Con la referencia
de 19 min locales por 7,7 min hospedados, la proyección es
18,32 × (7,7 / 19) ≈ 7,42 min. El total local superó el umbral de 12 min. El
límite de `custody` sube a 17 min al añadir a los 15 min iniciales un margen
del 25 % de la proyección y redondear al minuto superior.

La integración de la importación offline y el checkpoint de adopción (#170)
midió 24 min 13 s (1 453 s) en Docker Desktop con Ubuntu 24.04, systemd 255
y PostgreSQL 16. Incluye la preparación local de Core, las pruebas y el
empaquetado. La importación consumió 259 s entre ambos ELF, la regeneración
del checkpoint 12 s y el diario 988 s. Con la misma equivalencia de 19 min
locales por 7,7 min hospedados, la proyección es
`((1453 / 60) × (7,7 / 19) + 4) × 1,25 ≈ 17,27 min`. Los 4 min cubren
la preparación del runner y el 25 % cubre la variación del job completo.
El límite de `custody` sube de 17 a 18 min.

### Límite de custodia tras integrar la PR #172

El job integrado midió 23 min 17 s (1397 s) en Docker Desktop,
con Ubuntu 24.04, systemd 255 y PostgreSQL 16. La medición incluye la
preparación de Core, las pruebas, el empaquetado y su verificación local.
Las herramientas ya estaban instaladas y la caché de Composer estaba disponible.
La proyección usa la referencia de 19 min locales por 7,7 min hospedados,
que sitúa los pasos medidos en 9,44 min hospedados. Se añaden 4 min
para preparación del runner y un 25 % de margen sobre el total.
`((1397 / 60) × (7,7 / 19) + 4) × 1,25 ≈ 16,79 min`.
El límite de `custody` se fija en **17 min**, redondeado al minuto superior.

### Recálculo tras Fix172a en la PR #172

Con el fixture real de `casefold` (`tests/isolation/custody-casefold.test.mjs`,
omitido por falta de `CONFIG_UNICODE` en el kernel local), la comprobación del
montaje en `storage/app/private/checkpoints`, el punto de inyección
`remove-unlinked`, la obtención de `mnt_id` desde los descriptores y la
revalidación de reintentos completados, el job completo midió 25 min 14 s
(1 514 s) en `apollo-custody-fix172a` (Ubuntu 24.04, systemd 255, PostgreSQL 16,
caché de Composer disponible y herramientas instaladas): 5 s de preparación de
caché, 6 s de Core, 28 s de principales, 102 s de systemd, 316 s de adaptador y
primitivas (8 s de retiro, 280 s de importación, 1 s de `casefold` omitido, 2 s
de cachés) y 1 057 s de checkpoint (26 s), ventana (65 s) y diario (966 s).
Con la misma equivalencia de 19 min locales por 7,7 min hospedados, 4 min de
preparación y 25 % de margen:
`((1514 / 60) × (7,7 / 19) + 4) × 1,25 ≈ 17,78 min`.
El límite de `custody` sube a **18 min**, redondeado al minuto superior.

### Recálculo tras Fix172b en la PR #172

Con la creación previa de `casefold.img`, el aislamiento de grafía mixta en la
importación y la verificación de recibos `schema_version: 2` / rechazo cerrado de
recibos `schema_version: 1` sin marcador coincidente en
`tests/isolation/custody-adoption-window.mjs`, el job completo midió 28 min 18 s
(1 698 s) en `apollo-custody-fix172b` sobre el candidato `942032c` (Ubuntu 24.04,
systemd 255 PID 1, PostgreSQL 16.15, caché de Composer disponible y herramientas
instaladas): 5 s de preparación de caché, 10 s de Core, 67 s de principales,
102 s de systemd, 382 s de adaptador y primitivas (7 s de retiro, 347 s de
importación, <1 s de `casefold` omitido por ausencia de `CONFIG_UNICODE` en el
kernel local, 2 s de cachés y empaquetado verificado) y 1 132 s de checkpoint
(20 s), ventana (37 s) y diario (1 075 s). Con la misma equivalencia de 19 min
locales por 7,7 min hospedados, 4 min de preparación y 25 % de margen:
`((1698 / 60) × (7,7 / 19) + 4) × 1,25 ≈ 19,34 min`.
El límite de `custody` sube a **20 min**, redondeado al minuto superior.

### Recálculo tras G1–G3 (comando de operador de adopción) en la PR #172

Al incorporar el punto de entrada de operador (`scripts/platform/adoption/cli.mjs`)
y su recorrido integrado con interrupciones en cada frontera y deriva en el
checkpoint (`tests/isolation/units.mjs --adoption-cli` sobre ambos ELF, release
y sanitizado), el job completo midió 30 min 44 s (1 844 s) en
`apollo-custody-gates172c` desde un checkout limpio de `9ba21cc` (Ubuntu 24.04,
systemd 255 PID 1, PostgreSQL 16.15, caché de Composer disponible y herramientas
instaladas): 4 s de preparación de caché, 5 s de Core, 14 s de principales,
104 s de systemd, 330 s de adaptador y primitivas (23 s de retiro, 262 s de
importación, <1 s de `casefold` omitido por ausencia de `CONFIG_UNICODE` en el
kernel local, 17 s de cachés y empaquetado verificado) y 1 387 s de checkpoint
(48 s), ventana (37 s), adopción integrada `--adoption-cli` con ambos ELF
(369 s) y diario (933 s). Con la misma equivalencia de 19 min locales por
7,7 min hospedados, 4 min de preparación y 25 % de margen:
`((1844 / 60) × (7,7 / 19) + 4) × 1,25 ≈ 20,57 min`.
El límite de `custody` sube a **21 min**, redondeado al minuto superior.

### Recálculo tras R172c, G4 y G5 (cachés Laravel y rollback) en la PR #172

Al incorporar la recuperación de registros staged vacíos (`9d9ab27`), la
validación de `legacy_root` previo a la reejecución de un handoff completado
(`7ba31ce`), la generación y verificación protegida de las cinco cachés de
Laravel mediante `apps/apollo/cache-build.php` (`eb1b4cf`) y el rollback por
etapa con diario durable y reanudación (`79a5bfb`, más `b55cc19` para armar la
inyección sanitizada tras publicar cachés) dentro de
`tests/isolation/units.mjs --adoption-cli` sobre ambos ELF (release y
sanitizado con `APOLLO_CUSTODY_INJECTION=1`), el job completo midió **38 min 56 s
(2 336 s)** en `apollo-custody-gates172d` desde un checkout limpio de `b55cc19`
(Ubuntu 24.04, systemd 255 PID 1, PostgreSQL 16.15, caché de Composer disponible
y herramientas instaladas): 4 s de preparación de caché, 4 s de Core, 25 s de
principales, 105 s de systemd, 301 s de adaptador y primitivas (8 s de retiro,
267 s de importación, <1 s de `casefold` omitido por ausencia de
`CONFIG_UNICODE` en el kernel local, 4 s de cachés y empaquetado con cinco
`SHA256SUMS` verificados) y 1 897 s de checkpoint (18 s), ventana (34 s),
adopción y rollback integrados `--adoption-cli` con ambos ELF (909 s) y diario
(936 s). Con la misma equivalencia de 19 min locales por 7,7 min hospedados,
4 min de preparación y 25 % de margen:
`((2336 / 60) × (7,7 / 19) + 4) × 1,25 ≈ 24,72 min`.
El límite de `custody` sube a **25 min**, redondeado al minuto superior.

### Recálculo tras R172d, G6 y G8 (primer arranque real y coherencia integrada) en la PR #172

Al incorporar las seis correcciones de `R172d` (`cdc8187`..`d3297f3`, incluyendo
la fijación de dispositivo/inodo en rollback, transmisión del descriptor de lock
a PHP durante el build, durabilidad `sync` al reanudar publicación/borrados y
límites de ruta por componentes) y añadir el primer arranque integrado con cuentas
reales (`ctl`/`rt`), unidades systemd y PostgreSQL 16 (`tests/isolation/units.mjs --adoption-first-start`,
commit `f329b47` enlazado en `c69f7b1`), el job completo midió **45 min 37 s
(2 737 s)** en `apollo-custody-gates172f` desde un checkout limpio de `c69f7b1`
(Ubuntu 24.04, systemd 255 PID 1, PostgreSQL 16.15, caché de Composer disponible
y herramientas instaladas): 4 s de preparación de caché, 9 s de Core, 13 s de
principales, 97 s de systemd, 357 s de adaptador y primitivas (8 s de retiro,
317 s de importación, <1 s de `casefold` omitido por ausencia de `CONFIG_UNICODE`
en el kernel local, 8 s de cachés y empaquetado verificado con cinco `SHA256SUMS`)
y 2 257 s de checkpoint (19 s), ventana (59 s), adopción y rollback integrados
`--adoption-cli` con ambos ELF (1 082 s), primer arranque integrado
`--adoption-first-start` (70 s) y diario (1 027 s). Con la misma equivalencia
de 19 min locales por 7,7 min hospedados, 4 min de preparación y 25 % de margen:
`((2737 / 60) × (7,7 / 19) + 4) × 1,25 ≈ 28,11 min`.
El límite de `custody` sube a **29 min**, redondeado al minuto superior.

### Calibración con mediciones hospedadas reales (`e3d9a6a` y `3302213`)

Las ejecuciones hospedadas reales en `ubuntu-24.04` confirman que la fórmula de
proyección sobre la medición local (`((local_min) × (7,7 / 19) + 4) × 1,25`)
conserva un margen seguro y sobrestima ligeramente conforme crece el job:

| Revisión | Local medido | Proyección con 25 % (límite) | Hospedado real | Uso del límite | Margen real |
| --- | ---: | ---: | ---: | ---: | ---: |
| `e3d9a6a` | 38 min 56 s | 24,72 min (25 min) | **20 min 43 s** | 82,87 % | 4 min 17 s |
| `3302213` | 45 min 37 s | 28,11 min (29 min) | **22 min 02 s** (05:48:51 → 06:10:53 UTC) | 75,98 % | 6 min 58 s |

En `3302213`, el tiempo hospedado real (`22,03 min`) quedó por debajo de la
estimación base sin margen (`22,49 min`) y dejó casi 7 minutos libres frente al
límite de **29 min** (75,98 % de uso). Por ello se mantiene el job `custody`
único con `timeout-minutes: 29` y la fórmula actual como cota conservadora.

**Opción futura de división (umbral > 80 % del límite) — ejecutada tras `c486e03`.** En la ejecución hospedada de `c486e03`, el job `custody` superó el límite de 29 min (el paso 11 inició a las 14:50:32 y se cortó a las 15:14:51 tras 24 min 19 s habiendo ejecutado solo `--adoption-checkpoint`, `--managed-adoption` y `--adoption-cli` en release ~11 min y sanitizado ~12 min, sin llegar a `--adoption-first-start` ni `--custody-journal`). Con la incorporación de la adopción *in situ*, el job se divide definitivamente en tres jobs paralelos bajo `needs.changes.outputs.core == 'true'`, todos obligatorios en `ci-required` (que falla ante cualquier fallo, cancelación o discrepancia de omisión respecto a `core`):

1. **`custody-build`** (`timeout-minutes: 15`): `setup-core`, `principals`, `systemd`, compilación única de release (`APOLLO_REQUIRE_VERIFIED_SOURCE=1`) y sanitizado, `custody-linux`, `retirement`, `import`, `casefold`, `adoption-caches`, carga de `custody-linux-x64-${{ github.sha }}` y `custody-linux-sanitized-x64-${{ github.sha }}`, y publicación de `outputs.release_sha256` / `outputs.sanitized_sha256`. Duración local medida ≈ 485 s (`8,08 min`): fórmula ADR-0025 `((8,08) × (7,7 / 19) + 4) × 1,25 = 9,09 min` → **15 min** con margen para `ubuntu-24.04` (~5–6 min reales observados para los pasos 1–10 en `c486e03`).
2. **`custody-journal`** (`needs: [changes, custody-build]`, `timeout-minutes: 20`): `setup-core`, descarga y verificación SHA-256 byte a byte (`sha256sum -c -`) del ELF release, PostgreSQL 16 y `--custody-journal`. Duración local medida = `1 042 s` (`17,37 min`, ~`17,8 min` con `setup-core`): fórmula ADR-0025 `((17,8) × (7,7 / 19) + 4) × 1,25 = 14,02 min` → **20 min** redondeado con holgura operativa.
3. **`custody-adoption`** (`needs: [changes, custody-build]`, `strategy.matrix.variant: [release, sanitized]`, `timeout-minutes: 25`): cada pierna descarga su artefacto y verifica byte a byte su digest SHA-256 contra `needs.custody-build.outputs`; `release` ejecuta `--adoption-checkpoint`, `--managed-adoption`, `--adoption-cli` (`new-tree` + `in-place`) y `--adoption-first-start`; `sanitized` ejecuta `--adoption-cli` (`APOLLO_CUSTODY_INJECTION=1`). Mediciones locales: pierna `release` ≈ `921 s` (`15,35 min`, `((15,8) × (7,7 / 19) + 4) × 1,25 = 13,00 min`), pierna `sanitized` = `823 s` (`13,72 min`, `((14,1) × (7,7 / 19) + 4) × 1,25 = 12,14 min`). Dado que en `c486e03` `--adoption-cli` hospedado tardó ~11 min + ~12 min por pierna (~1,3× respecto al contenedor local), se fija **`timeout-minutes: 25`** por pierna manteniendo cada ejecución bajo ~20 min hospedados con >5 min de margen.

Los dos artefactos de `custody-build` se conservan 30 días. GitHub permite
[reintentar jobs hasta 30 días después de la ejecución original](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs).
Un reintento parcial reutiliza los resultados de `custody-build` si ese job
ya pasó. La descarga conserva el nombre ligado al SHA y cada consumidor
vuelve a comprobar el digest del ELF.

### Partición de adopción tras `52804f2`

La pierna release consumió los 25 min asignados durante el primer arranque y la
sanitizada terminó en 22:40. Los tiempos de fase del [CI de `52804f2`](https://github.com/IngBisono/apollo-erp/actions/runs/49152962389)
permiten calcular por separado G1–G5 para árbol nuevo y la transición con sus
negativos, interrupciones y rollback para el camino in situ. La variante release
conserva checkpoint, ventana administrada y G6 (primer arranque de ambos caminos);
la variante sanitizada conserva las pruebas de CLI con inyección para ambos caminos.

Las matrices hospedadas de [`af5479f`](https://github.com/IngBisono/apollo-erp/actions/runs/49176351505)
y [`1de4afb`](https://github.com/IngBisono/apollo-erp/actions/runs/49189873795)
incluyen los preflights y las regresiones de R172i. Para cada pierna se toma
la mayor duración entre ambas mediciones del job en `ubuntu-24.04` y
la estimación inicial con reserva para R172i. La medición hospedada sustituye
el término histórico `local_min × (7,7 / 19)`. El límite es
`ceil((base_min + 4) × 1,25)`, con los 4 min reservados para variación
del runner y preparación. La calibración incorpora también las mediciones de
[`7ad7fbe`](https://github.com/IngBisono/apollo-erp/actions/runs/49199293331)
y [`3d9e327`](https://github.com/IngBisono/apollo-erp/actions/runs/49211963997).

| Pierna de `custody-adoption` | Estimación inicial con reserva | `af5479f` | `1de4afb` | `7ad7fbe` | `3d9e327` | Base + 4 min | Límite | Uso con reserva |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `release, new-tree` | 19:27 | 16:23 | 24:54 | 19:51 | 16:16 | 28:54 | 37 min | 78,1 % |
| `release, in-place` | 9:00 | 13:22 | 8:49 | 11:44 | 12:09 | 17:22 | 22 min | 78,9 % |
| `sanitized, new-tree` | 19:48 | 24:12 | 20:38 | 28:32 | 28:18 | 32:32 | 41 min | 79,3 % |
| `sanitized, in-place` | 6:46 | 5:34 | 5:28 | 7:57 | 5:30 | 11:57 | 15 min | 79,7 % |

`ci-required` depende del resultado agregado de las cuatro piernas de
`custody-adoption`. La matriz ejecuta todas las combinaciones cuando aplica
`core` y no permite errores por pierna.
