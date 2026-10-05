# Matriz de adopción de AureusERP — APOLLO-011

Fecha: 2026-10-03; composición actualizada el 2026-10-05. Revisión: `070cacc4ec39939ac3ddbf3f62cbad8bbd0000a9` + `patches/aureuserp/070cacc4-apollo-composition.patch`.

## Dictamen

**PASS para continuar desarrollo local con adaptadores; NO APTO todavía para uso operativo o exposición pública.** Se ratifica el núcleo y PostgreSQL, no la adopción directa de todos sus endpoints/pantallas. Issue de seguimiento: [#4](https://github.com/IngBisono/apollo-erp/issues/4). La revisión no constituye un pentest ni una certificación contable o fiscal.

## Evidencia reproducible

| Criterio | Resultado | Evidencia y límite |
| --- | --- | --- |
| Instalación y lock | PASS | `setup-core.mjs` instala 161 paquetes runtime y 47 de desarrollo; aplica el diff exacto autorizado, sin resolver versiones ni ejecutar hooks de actualización automática. |
| Integridad | PASS | `verify-core.mjs integrity`: HEAD exacto, único diff aprobado, versiones instaladas coincidentes. Pruebas negativas rechazan otra revisión y parche alterado. |
| Extensión externa | PASS con excepción acotada | `apps/apollo/bootstrap.php` registra el provider propio; `apollo:about` devuelve identidad/locale/zonas sin credenciales. ADR-0018 autoriza únicamente la exclusión de la composición NativePHP/Barcode además de las correcciones del lock. |
| Calidad del módulo propio | PASS | Sintaxis PHP, Pint y PHPStan nivel 5; no afirma que todo upstream supere ese análisis. |
| PostgreSQL | PASS | Migraciones e instalación upstream dentro de PostgreSQL 16 desechable; tablas de usuarios, empresas, contactos y asientos verificadas desde Apollo. |
| Permisos base | PASS limitado | `partners/tests/Feature/API/V1/PartnerTest.php`: autenticación, denegación sin permiso y uso autorizado. Falta la matriz de roles y acciones específica de Apollo (APOLLO-020). |
| Multiempresa | PASS limitado | `support/tests/Feature/Workflows/CompanyIsolationTest.php` y workflows de Accounts: empresas permitidas/activas, exclusión de empresa ajena y propiedades por compañía. Registros con empresa nula pueden ser compartidos. No prueba aislamiento de operadores. |
| Libro contable | PASS limitado | `accounts/tests/Feature/Workflows`: facturas, proveedores, pagos completos/parciales, conciliación, reversos, impuestos, redondeo y moneda; asientos balanceados y rechazos de casos inválidos. No prueba reglas fiscales dominicanas ni los futuros casos de uso turísticos. |
| Dependencias conocidas | PASS al ejecutar auditoría | `composer audit --locked` incluye desarrollo. Se debe repetir en cada PR; cero avisos no equivale a ausencia de vulnerabilidades desconocidas. |
| API expuesta directamente | FAIL para producción | Login upstream crea un token sin restricciones/expiración explícitas y no aplica un desafío MFA; la ruta inspeccionada no declara throttle. No se publicará como API Apollo (APOLLO-020/022). |
| Auditoría crítica | FAIL como garantía transaccional | `HasLogActivity::logModelActivity()` reporta excepciones y retorna `null`. Chatter no demuestra que una operación monetaria falle si no se registra auditoría (APOLLO-024). |
| Aislamiento entre operadores | NO VALIDADO aún | Requiere despliegues/bases dedicados y pruebas negativas Apollo (APOLLO-021), no basta `company_id`. |
| Frontend, E2E y e-CF | FUERA de esta entrega | No se instala npm upstream ni se prueba UI. APOLLO-012/014/023 y etapa fiscal tienen sus propios gates. |

La suite seleccionada contiene **192 pruebas y 345 assertions**; adicionalmente hay verificaciones explícitas de bootstrap/esquema en `tests/core/integration.php`. No se ejecutó toda la suite de inventarios, manufactura, nómina o web. El historial de CI del PR y `GATES.core-foundation.md` conservan la evidencia de ejecución vigente.

### Hallazgos del entorno

- La ejecución inicial mostró advertencias de Dotenv al no existir `.env`; no eran fallos de las assertions. El runner crea exclusivamente `.env.testing` vacío de secretos, sin reemplazar archivos locales, y lo limpia al terminar.
- Composer advierte sobre namespaces PSR-4 de `TableViewFactory` y helpers de tests upstream. Los helpers se cargan explícitamente en la suite. No se modifica el núcleo para ocultar los avisos; el uso de esas factories fuera de la suite necesitará corrección/adaptación específica.
- A diferencia de una conclusión preliminar del spike, **sí existe MFA**: `app/Providers/Filament/AdminPanelProvider.php`, los contratos/traits del modelo User y la migración `2026_01_23_074142_add_multi_factor_auth_columns_in_users_table.php`. Esto no corrige por sí solo el endpoint de login API.

## Inventario de módulos y decisión

Los 28 manifiestos de `plugins/webkul/*/composer.json` se agrupan aquí; “reutilizar” indica dirección arquitectónica, no que el adaptador turístico esté construido.

| Módulos | Decisión en Apollo | Punto de extensión / restricción |
| --- | --- | --- |
| `plugin-manager`, `support` | Reutilizar infraestructura | `PackageServiceProvider`, migraciones, bindings del contenedor, `CompanyContext`, monedas y secuencias. Provider Apollo externo; no modificar providers upstream. |
| `security` | Reutilizar modelos/permisos, adaptar entrada | Laravel/Sanctum y Spatie/Shield como mecanismos; políticas Apollo por caso de uso, sesión/MFA, límites y tests negativos antes de exposición. Administrador no puede omitir invariantes monetarias. |
| `partners`, `contacts` | Única fuente de contactos | Adapter de contactos contra modelo/servicios del núcleo; referencias por ID. Agencias, clientes y proveedores no se duplican en CRM. Visibilidad de proveedor se controla en DTOs Apollo. |
| `accounts`, `accounting`, `invoices`, `payments` | Único libro y flujos financieros base | `Webkul\Account\Facades\Account`, `AccountManager`, `TaxManager`, registros de schema y propiedades por compañía. Adapter financiero controla transacción, idempotencia y auditoría; dominio turístico nunca escribe `accounts_*` directamente. |
| `products` | Catálogo económico de soporte | `ProductSchemaRegistry`/`ProductUsageRegistry`; no forzar rutas, salidas y disponibilidad dentro de un producto genérico. Catálogo turístico publica contratos y enlaza cuando corresponde. |
| `sales`, `purchases` | Reutilización selectiva posterior | No equiparar una venta genérica a una reserva. Mantener cotización/traspaso Apollo; evaluar servicios de compras para compromisos con proveedores sin duplicar CxP. |
| `chatter`, `fields` | Soporte, no garantía crítica | Registros/extensiones de schema y actividad; auditoría crítica propia transaccional y contratos de campos. No dar acceso a notas internas desde DTOs/vouchers. |
| `table-views`, `full-calendar`, `analytics` | Referencia/reutilización condicionada | Evaluar UI/API en APOLLO-012; no acoplar React a Livewire ni al esquema SQL. |
| `employees` | Referencias internas, adopción posterior | No crear empleados paralelos al núcleo; futura relación con representantes/choferes vía adapter. Sin nómina en MVP. |
| `inventories`, `manufacturing`, `maintenance`, `barcode` | No habilitar por defecto en MVP | No aportan la primera capacidad turística. Barcode queda sin provider y sin dependencias NativePHP; reactivarlo exige una nueva revisión. |
| `projects`, `timesheets`, `time-off`, `recruitments` | Diferidos | Evitar complejidad de proyectos/RR. HH. ajena al alcance inicial. |
| `website`, `blogs` | No adoptar en MVP | Portales/PWA/B2C quedan para fases posteriores; no habilitar un segundo frontend público del núcleo. |

## Integración prevista y controles siguientes

La capa de composición conoce Aureus; el dominio de Apollo no. Un adapter traduce los contratos propios a los servicios del núcleo y retorna DTOs estables. Los registros `PartnerSchemaRegistry` y `ProductSchemaRegistry` y el registro de relaciones/casts de Accounts permiten ampliar datos sin editar clases base. Las APIs administrativas existentes son evidencia del comportamiento del núcleo, no el contrato público que consumirá React.

| Gate posterior | Trabajo concreto |
| --- | --- |
| APOLLO-012/014 | Recurso React por API versionada; caso de uso independiente, repositorio sustituible y evento/outbox. |
| APOLLO-015 | SBOM completo verificable, licencias de artefactos frontend y obligaciones LGPL; no distribuir el producto antes de cerrarlo. |
| APOLLO-020/022 | MFA también en la entrada elegida, rate limits, permisos por recurso/acción, sesiones/tokens acotados y pruebas de denegación. No heredar proxies confiables `*` de `bootstrap/app.php` para producción. |
| APOLLO-021 | Prueba entre dos operadores, aislamiento de credenciales/bases/archivos y backup/restore. |
| APOLLO-024 | Auditoría obligatoria, datos anterior/nuevo, actor y correlación; no aceptar un log best-effort como control financiero. |
| Finanzas MVP | Adapter contable idempotente; agrupación de servicios elegibles, snapshot de tasa USD/DOP, recargos y pagos/recibos sin un segundo ledger. |

## Procedencia

La licencia raíz de AureusERP es MIT, copyright Webkul Software 2010–2025. Los archivos fuente permanecen en el checkout y conservan avisos. No se han copiado fragmentos de Odoo, ERPNext, Atomic, Krayin, Bagisto ni 21st.dev en esta entrega. Ver [THIRD_PARTY_NOTICES](../../THIRD_PARTY_NOTICES.md) para dependencias no permisivas detectadas y límites de distribución.
