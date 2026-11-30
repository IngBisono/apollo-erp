# Identidad y autorización — primer incremento de APOLLO-020

Estado: en desarrollo en M1. Este incremento implementa el límite de autorización del backend; no completa APOLLO-020 ni habilita una instalación operativa.

## Qué existe

- Identidad canónica: `Webkul\Security\Models\User` de AureusERP. Apollo no copia usuarios, contraseñas ni contactos.
- Membresías: tabla propia `apollo_identity_memberships`, enlazada a `users`, con operador, sucursal opcional, perfil, versión del paquete, estado y vigencia UTC.
- Cinco perfiles internos iniciales: Administrador general, Reservaciones, Operaciones, Ventas y Finanzas. Auditoría y aprobación gerencial están integradas en Administración, conforme a ADR-0016.
- Dominio y casos de uso sin Laravel ni tablas upstream. Solo el adaptador de infraestructura conoce el modelo canónico.
- Paquetes de capacidades de negocio versionados. Los permisos de recursos Filament/Spatie no se importan implícitamente: sus nombres y sus roles globales no prueban autorización turística por membresía.
- Proyección autenticada de identidad, contexto y acceso a áreas. No devuelve correo, contraseña, proveedor, precio ni datos de reservas.

El paquete v1 de Reservaciones no incluye cobro por defecto. La [administración de membresías](membership-administration.md), integrada en backend mediante PR #77, concede explícitamente `reservation-payments:v1` y exige MFA para `reservations.collect_payment`. Finanzas conserva capacidades distintas de facturación/CxC, CxP y tesorería para poder separarlas posteriormente. Tener una capacidad no evita las validaciones y aprobaciones que deba exigir cada caso de uso monetario.

## Matriz base v1

| Perfil | Capacidades | Alcance |
| --- | --- | --- |
| Reservaciones | consulta, escritura, cancelación y suspensión de reservas | operador y sucursal de la membresía |
| Operaciones | consulta, despacho, transiciones y costos operativos | operador y sucursal de la membresía |
| Ventas | consulta, oportunidades, cotizaciones y traspasos | operador/sucursal y registros asignados al usuario |
| Finanzas | consulta, facturas, CxC, CxP, tesorería y reembolsos | operador y sucursal de la membresía; las reglas financieras se evalúan aparte |
| Administrador general | capacidades transversales, miembros, configuración, auditoría y aprobación gerencial | operador y sucursal de la membresía; sin bypass de invariantes |

La prueba recorre todos los perfiles y todas las capacidades contra una matriz esperada independiente. Una capacidad nueva obliga a revisar la matriz. Cambiar el significado de un paquete publicado requiere otra versión; una versión desconocida niega acceso.

## Contexto y denegaciones

`APOLLO_OPERATOR_ID` identifica el operador del despliegue. Debe ser un identificador estable de 3 a 64 caracteres en minúsculas, números o guiones. Nunca se obtiene del cuerpo, query o headers de la petición. Si falta o es inválido, la autorización falla cerrada.

La variable se lee únicamente en la configuración del módulo. `php apps/apollo/artisan config:cache` conserva las extensiones Apollo al generar la caché; el comando upstream por sí solo no sirve para esta composición. Con caché activa, el provider no vuelve a consultar dotenv ni sobrescribe el operador. Cambiar el operador del despliegue exige reconstruir su configuración, no enviar otro header.

`X-Apollo-Membership` selecciona explícitamente una membresía del usuario autenticado. No concede permisos por sí mismo. El repositorio filtra por usuario, operador e ID; el caso de uso verifica identidad activa, membresía activa, inicio inclusivo, fin exclusivo y versión conocida en cada solicitud. No hay caché de capacidades que retrase la revocación.

Un administrador no puede seleccionar la membresía de otra persona ni otro operador. Una sucursal concreta nunca concede acceso a toda la organización al omitir la sucursal objetivo. Ventas requiere que el recurso esté asignado al actor tanto para leer como para escribir. Las consultas de registros futuras deberán aplicar estos mismos alcances antes de cargar o serializar datos; las rutas actuales solo devuelven una proyección de navegación.

Los perfiles externos, choferes y soporte temporal no están activados en esta entrega. Un perfil almacenado desconocido no recibe acceso. No se concede `super_admin` upstream como sustituto de una membresía Apollo.

## Contrato provisional protegido

Los endpoints están registrados por `IdentityServiceProvider`, bajo el middleware estándar `web` y `auth:web` de Laravel:

| Método/ruta | Resultado |
| --- | --- |
| `GET /api/apollo/v1/identity` | membresías vigentes del usuario dentro del operador del despliegue |
| `GET /api/apollo/v1/identity/context` | perfil, capacidades y alcance de la membresía seleccionada |
| `GET /api/apollo/v1/identity/areas/{area}` | acceso autorizado a reservaciones, operaciones, ventas, finanzas o administración |

Las dos últimas requieren `X-Apollo-Membership`. Sin autenticación devuelve 401; sin membresía válida o capacidad devuelve 403; área desconocida devuelve 404. Las respuestas no se almacenan en caché. Las futuras mutaciones siguen sujetas a CSRF y a autorización por caso de uso. PR #83 integra el contrato OpenAPI inicial y los errores transversales; las futuras rutas deben ampliar ese mismo contrato, sin anticipar el cierre de APOLLO-022.

El primer incremento no añadió login. El incremento posterior de [autenticación de sesión](session-authentication.md) agrega cookies/CSRF, login, cierre, revocación y validación MFA mediante HTTP real, con un router exclusivamente de pruebas. Las pruebas de matriz del kernel simulan una autenticación completada; la suite independiente de sesiones comprueba credenciales y MFA. Todavía no hay entrypoint público ni interfaz de acceso operativa.

## Verificar

Desde la raíz, usando Node de `.node-version` y el entorno de la base técnica:

```powershell
node scripts/verify-identity.mjs unit
node scripts/verify-identity.mjs quality
node scripts/verify-identity.mjs configuration
node scripts/verify-identity.mjs integration
node scripts/verify-core.mjs integrity
```

La integración crea PostgreSQL 16 con nombre `apollo-identity-<uuid>`, contraseña efímera y puerto solo en loopback. Fuerza la base `apollo_identity_test`, crea `.env.testing` exclusivamente, migra por el bootstrap Apollo y destruye solo su contenedor al terminar. Si existe un `.env.testing`, rechaza sobrescribirlo. No ejecutar en paralelo con otros runners sobre el mismo checkout.

Comprueba los perfiles por rutas HTTP, selección ajena, cruce de operador, identidad desactivada/eliminada, membresía revocada, vigencia, perfil/versión desconocidos, UUID malformado, contexto ausente, campos excluidos, restricción de eliminación de usuario y rollback/reaplicación sin borrar usuarios. El runner exige el marcador posterior a todas las aserciones, porque el manejador de excepciones Laravel puede imprimir un error sin devolver un código de salida no cero.

Repite la suite HTTP con una caché realmente generada por el CLI Apollo y sin `APOLLO_OPERATOR_ID` en el entorno del proceso lector. El caché usa una ruta relativa portable bajo `bootstrap/cache`, con nombre aleatorio y limpieza al finalizar; no reemplaza la caché del desarrollador. La prueba `configuration` reproduce ese borde sin abrir una base de negocio.

## Siguiente trabajo para cerrar APOLLO-020

La composición conserva las garantías de reautenticación MFA de [ADR-0019](../decisions/0019-filament-mfa-security-remediation.md). [ADR-0026](../decisions/0026-filament-security-remediation.md) registra la versión vigente de Filament y sus dependencias, con el mismo pin Aureus y la exclusión de dependencias móviles.

1. Completar recuperación de cuenta e interfaz de configuración. Login, cierre, revocación, throttling y CSRF están integrados mediante PR #74; enrolamiento backend mediante PR #75 y [recuperación de contraseña](password-recovery.md) mediante PR #76. Estos incrementos no sustituyen los recorridos pendientes.
2. Completar [administración de miembros](membership-administration.md): concesión/revisión/revocación, paquete adicional, suplencias y auditoría backend integrados mediante PR #77; [directorio e historial](membership-queries.md) mediante PR #79 y [motor de alta/bootstrap](user-onboarding.md) mediante PR #80. Invitación HTTP integrada mediante PR #81 y [consulta de eventos de seguridad](security-event-queries.md) mediante PR #82; interfaz y soporte temporal aún no están terminados.
3. Completar las interfaces restantes. [Acceso/contexto/navegación](session-access-ui.md) consume el API real con un único perfil vigente y pruebas de navegador, accesibilidad, red y consola; no sustituye alta, administración, historial o recuperación UI.

APOLLO-021 verificará además aislamiento entre despliegues/bases y backup/restore. Los límites de contexto probados aquí no sustituyen esa certificación.
