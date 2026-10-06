# ADR-0018: Excluir temporalmente la composición móvil de AureusERP

- Estado: Aceptado para el MVP
- Fecha: 2026-10-05

## Contexto

El núcleo fijado de AureusERP incorpora directamente `aureuserp/nativephp-remote` y
`nativephp/mobile` para una aplicación móvil de inventario/códigos de barras. Ese flujo
no pertenece al MVP turístico de Apollo. Además, la revisión inmutable de
`aureuserp/nativephp-remote@v0.1.0` declara MIT pero no contiene el aviso íntegro
aplicable, por lo que el control legal de APOLLO-015 lo bloquea.

El propietario aprobó excluir temporalmente ambas dependencias móviles. La PWA futura
de choferes es un cliente web independiente y no depende de NativePHP ni del plugin
Barcode.

## Decisión

1. Mantener AureusERP fijado en `070cacc4ec39939ac3ddbf3f62cbad8bbd0000a9`.
2. Aplicar una única composición reproducible que conserva las dos actualizaciones de
   seguridad ya aprobadas y elimina de `composer.json` y `composer.lock`
   `aureuserp/nativephp-remote`, `nativephp/mobile` y sus dependencias exclusivamente
   transitivas.
3. Retirar `BarcodeServiceProvider` de `bootstrap/providers.php`. El código upstream del
   plugin permanece en el checkout inmutable, pero no se registra ni expone en el MVP.
4. Verificar el diff completo contra
   `patches/aureuserp/070cacc4-apollo-composition.patch`; cualquier otro cambio se
   rechaza.
5. Reintroducir una aplicación móvil nativa o Barcode solo mediante una nueva revisión
   de alcance, arquitectura, seguridad, licencia y procedencia.

## Consecuencias

Apollo pierde temporalmente la carcasa NativePHP, navegación nativa, puente de cámara,
vibración y avisos del módulo Barcode. No pierde Reservaciones, Operaciones, CRM,
Finanzas, el frontend React ni la PWA prevista para choferes.

La instalación tiene un grafo Composer menor y elimina el hallazgo legal que impedía
APOLLO-015. Las actualizaciones futuras del pin de Aureus deberán reconciliar
explícitamente esta composición; no se puede asumir que el módulo móvil seguirá
excluido por defecto.

Actualización posterior: ADR-0019 conserva esta exclusión y agrega al mismo
parche únicamente la remediación de seguridad de Filament v5.8.3.
