# Inventario legal inicial — APOLLO-015

Alcance: locks completos de Composer y npm (incluidos desarrollo, binarios opcionales
y herramientas Aureus no instaladas), 28 módulos del núcleo, su raíz MIT y el Input
adaptado de Atomic. No equivale a certificar una distribución comercial.

## Artefactos y control

- `notice-evidence.json`: origen y hash de cada texto conservado, fuentes correspondientes
  inmutables y huellas de bibliotecas copyleft sin modificar.
- `texts/`: avisos íntegros, deduplicados por SHA-256; Git no cambia sus bytes.
- `inventory.json`: ledger por versión, licencia elegida, avisos, obligaciones y hallazgos.
- `apollo-m0-sbom.cdx.json`: inventario CycloneDX 1.5 de componentes y ubicaciones en locks.
  No afirma inventariar cada biblioteca embebida en ejecutables de terceros.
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
en `apps/backoffice`. Desde la raíz:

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
Filament v5.8.1 usa el aviso del commit fijado de su monorepo; saxes 6.0.0 usa LICENSE
de su tag fijado. La procedencia específica permanece en cada registro.

## Hallazgo que impide cerrar esta entrega

`aureuserp/nativephp-remote@v0.1.0` declara MIT, pero ni el paquete instalado ni la
revisión fijada `398e13f6c59c1eb38e91c0082cc970c3dc6bc037` contienen el texto/aviso
completo. No se inventó un copyright ni se sustituyó por el de otro repositorio.
El ledger lo registra como bloqueado y CI debe fallar hasta obtener evidencia
oficial aplicable o aprobar una composición distinta mediante revisión técnica.
El PR se mantiene en borrador; APOLLO-015 y M0 siguen abiertos.

## Límites de distribución

LGPL se consume como PHP separable/reemplazable, sin editar sus bibliotecas. MPL
se usa en herramientas QA/build, no en el bundle de la aplicación. Fuentes, avisos
y modificaciones deben volver a evaluarse antes de empaquetar o distribuir Apollo.
La licencia propietaria de Apollo no elimina estas obligaciones. No se incorpora
código de Odoo, ERPNext, Voyant, Krayin, Bagisto ni 21st.dev.

Fuentes: [política aprobada](../decisions/0004-licensing-and-provenance.md),
[MPL FAQ](https://www.mozilla.org/en-US/MPL/2.0/FAQ/),
[LGPL-3.0](https://www.gnu.org/licenses/lgpl-3.0.html),
[paquete pendiente](https://github.com/aureuserp/nativephp-remote/tree/398e13f6c59c1eb38e91c0082cc970c3dc6bc037).
