# Laboratorio persistente — APOLLO-014

Entrega técnica del 2026-10-05. La misma pantalla React de APOLLO-012 puede listar,
crear y editar zonas sintéticas mediante PHP y PostgreSQL. Los datos sobreviven al
reinicio de PHP; se eliminan al terminar la prueba y destruir su contenedor.
No es el catálogo turístico operativo.

## Recorrido

`React → HTTP experimental v1 → ZoneHttp → Zones → ZoneRepository → PostgreSQL + outbox`

- `Domain` y `Application` no dependen de Laravel, HTTP ni del almacenamiento.
- `PostgresZoneRepository` implementa la persistencia y confirma la zona y su evento
  en la misma transacción. Si cualquiera falla, no se guarda ninguno.
- La interfaz usa el mismo `ZonesApi`. Solo cambia la configuración del proxy Vite;
  no se modifican los casos de uso para conectar otra interfaz.
- El contrato está en `docs/contracts/lab-v1.openapi.json`. Las pruebas HTTP validan
  el subconjunto de JSON Schema que utiliza; no es un validador OpenAPI universal.
- El arranque aislado usa Illuminate Database del lock fijado de Aureus, sin cargar
  sus proveedores de UI ni exponer sus rutas. No se modifica el núcleo upstream.

Una creación duplicada y una edición con versión obsoleta devuelven 409. No hay
reintentos automáticos de escritura. La outbox conserva un evento por zona/versión,
con snapshot y fecha UTC. Todavía no incluye distribución de eventos ni auditoría
de identidad: estas capacidades y la idempotencia de reservas/pagos pertenecen a
los módulos posteriores. Ninguna tabla de laboratorio es una tabla de negocio.

## Verificación reproducible

Requiere el core instalado, Node de `.node-version`, PHP y Docker Linux activos.
Desde `apps/backoffice`, ejecutar `npm ci --ignore-scripts`, `npm run verify` y
`npx playwright install chromium`. Luego, desde la raíz:

```powershell
node scripts/verify-lab.mjs unit
node scripts/verify-lab.mjs quality
node scripts/verify-lab.mjs integration
node scripts/verify-core.mjs integrity
```

El runner crea PostgreSQL 16 con contraseña aleatoria y puerto exclusivo en
`127.0.0.1`. Crea solamente sus tablas en `apollo_lab_test`, ejecuta las pruebas,
inicia dos procesos PHP para enfrentar ediciones concurrentes y reinicia uno para
comprobar persistencia. Finalmente ejecuta Playwright contra el build a través del
proxy y verifica que cada versión tiene su evento. Detiene sus procesos y elimina
su contenedor en `finally`. No acepta una base de datos externa ni modifica datos
de desarrollo existentes. No hay migraciones destructivas sobre Aureus.

Usa puertos dinámicos, por lo que no necesita cerrar el laboratorio que ya esté en
4173. Las capturas quedan en `apps/backoffice/test-results/`. El workflow Core
foundation ejecuta la misma verificación integrada en Linux; Frontend laboratory
conserva las pruebas contra el simulador.

## Límites

- La entrada `lab-router.php` está desactivada salvo `APP_ENV=testing` y
  `APOLLO_LAB_ENABLED=1`, y solo se sirve mediante PHP CLI local. No es una API pública.
- Host, conexión local, origen y cabecera de laboratorio se validan. No son credenciales
  ni reemplazan la autenticación o el aislamiento multioperador de APOLLO-020/021.
- `APOLLO_LAB_BACKEND_URL` activa el proxy local durante las pruebas; si no existe,
  el laboratorio de APOLLO-012 continúa usando el simulador en memoria.
- No hay reservas, precios, facturas, usuarios operativos ni integración con Travel Easy.
- El SQL es un fixture de instalación desechable. No constituye una estrategia de
  migraciones de producción, ni un libro contable ni un catálogo canónico adicional.
- No se incorporaron dependencias ni componentes de terceros nuevos.

APOLLO-014 y APOLLO-012 están integrados mediante PR #67/#68 y cerrados el 2026-10-05.
El run Core foundation [37348451968](https://github.com/IngBisono/apollo-erp/actions/runs/37348451968)
verifica el recorrido completo sobre `main` `56a41191e0af83a715e16d185a553333a1913d64`,
incluida la espera TCP corregida en #70. El cierre técnico no cierra M0 ni las
capacidades de identidad, aislamiento y negocio que siguen pendientes.
