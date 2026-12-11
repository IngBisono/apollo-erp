# Inventario legal inicial — APOLLO-015

Alcance: locks completos de Composer y npm (incluidos desarrollo, binarios opcionales
y herramientas Aureus no instaladas), 28 módulos del núcleo, su raíz MIT y las
piezas explícitas de `scripts/legal/fragments.mjs`: Input de Atomic y Spinner de
shadcn seleccionado mediante 21st. No equivale a certificar una distribución comercial.

## Artefactos y control

- `notice-evidence.json`: origen y hash de cada texto conservado, fuentes correspondientes
  inmutables y huellas de bibliotecas copyleft sin modificar.
- `texts/`: avisos íntegros, deduplicados por SHA-256; Git no cambia sus bytes.
- `inventory.json`: ledger por versión, licencia elegida, avisos, obligaciones y hallazgos.
- `apollo-m0-sbom.cdx.json`: inventario CycloneDX 1.5 de componentes en locks y de
  componentes embebidos que tengan un registro manual explícito.
- `config/licensing-policy.json`: revisiones exactas por versión, excepciones permisivas
  acotadas y una resolución de metadatos de Tailwind basada en su archivo verificado por SRI.

GPL/AGPL/SSPL/BSL, identificadores desconocidos, ausencia de licencia/aviso y copyleft
sin revisión hacen fallar el mismo verificador usado por CI. Una alternativa BSD
válida no queda bloqueada por contener otra alternativa GPL. Las pruebas incluyen
controles positivos, avisos alterados, fuentes ausentes, modificaciones y versiones
sin aprobar. LGPL-3.0 conserva también el texto GPL-3.0 incluido por milon/barcode;
eso es un aviso requerido, no la adopción de una dependencia exclusivamente GPL.

## Reproducir

Usar el entorno documentado, instalar el núcleo y ejecutar `npm ci --ignore-scripts`
en `apps/backoffice` y `tools/api-contracts`. Ambos locks npm se incluyen junto
al lock npm de Aureus y su lock Composer; el compilador del generador es tooling
aislado y no una segunda dependencia runtime del frontend. Desde la raíz:

```text
node --test tests/legal/*.test.mjs
node scripts/legal-inventory.mjs --check
node scripts/legal-inventory.mjs --verify-sources
```

`--check` recalcula desde locks/política/evidencia y compara ambos artefactos. También
verifica avisos y huellas copyleft instaladas. `--verify-sources` verifica además los
archivos completos de fuentes referenciados por commit y SHA-256. No ejecuta su código.

Para actualizar evidencia tras una revisión explícita:

```text
node scripts/legal/collect-evidence.mjs
node scripts/legal-inventory.mjs --write
```

El colector no aprueba licencias: incluso `--write` termina con código 1 si quedan
hallazgos. Los archivos oficiales descargados van a `.apollo/legal-cache`, ignorado
por Git. No se ejecutan hooks, no se extraen rutas del archivo al workspace y no se
registran secretos. Los textos de paquetes binarios que omiten aviso se recuperan
de su paquete canónico **de la misma versión**, verificado con el SRI del lock.
Filament v5.8.3 usa el aviso del commit fijado de su monorepo; saxes 6.0.0 usa LICENSE
de su tag fijado. La procedencia específica permanece en cada registro.

### Componentes embebidos fuera del lock

El lock no representa por separado código de terceros incluido dentro de otro
paquete. Para cada componente confirmado, registra en `scripts/legal/embedded.mjs`
el nombre, versión, licencia SPDX, origen, paquete anfitrión, distribución y
integridad del anfitrión. Incluye evidencia manual con la URL de fuente fijada y su
SHA-256, y enlaza el aviso conservado mediante su origen, ruta y SHA-256. El
colector preserva esos registros; el inventario vuelve a resolver el anfitrión
desde la ubicación exacta del lock y exige que coincidan nombre, versión, URL de
distribución e integridad. Si falta o cambia el anfitrión, el componente queda
bloqueado y debe revisarse de nuevo; la evidencia manual no sustituye ese cotejo.
El inventario también verifica los avisos y `--verify-sources` descarga la fuente
permitida y contrasta su hash. No se agregan
entradas artificiales al lock ni se omiten controles. Tras cambiar este registro,
ejecuta `node scripts/legal/collect-evidence.mjs`, `node scripts/legal-inventory.mjs
--write`, `node scripts/legal-inventory.mjs --verify-sources` y
`node scripts/frontend-sbom.mjs --check`. El SBOM legal incluye estas entradas
manuales; el SBOM frontend sigue representando estrictamente su grafo bloqueado.

## Exclusión móvil aprobada

`aureuserp/nativephp-remote@v0.1.0` declaraba MIT sin aportar un texto/aviso completo.
El propietario aprobó una composición distinta en ADR-0018: el MVP excluye ese paquete,
`nativephp/mobile`, sus dependencias exclusivamente transitivas y el registro de
Barcode. No se inventó un aviso ni se heredó el copyright de otro repositorio. Una
reintroducción futura exige una revisión nueva; no basta restaurar la línea Composer.

## Límites de distribución

LGPL se consume como PHP separable/reemplazable, sin editar sus bibliotecas. MPL
se usa en herramientas QA/build, no en el bundle de la aplicación. Fuentes, avisos
y modificaciones deben volver a evaluarse antes de empaquetar o distribuir Apollo.
La licencia propietaria de Apollo no elimina estas obligaciones. No se incorpora
código de Odoo, ERPNext, Voyant, Krayin ni Bagisto. La selección de 21st es
individual y está documentada en [21st-spinner.md](21st-spinner.md).

Fuentes: [política aprobada](../decisions/0004-licensing-and-provenance.md),
[MPL FAQ](https://www.mozilla.org/en-US/MPL/2.0/FAQ/),
[LGPL-3.0](https://www.gnu.org/licenses/lgpl-3.0.html),
[composición móvil excluida](../decisions/0018-exclude-aureus-mobile-composition.md).
