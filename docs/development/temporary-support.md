# Soporte técnico temporal — APOLLO-020

Estado: integrado en `main` mediante PR #133 (2026-12-02), con `ci-required`
en verde. La auditoría CP2 confirmó dominio,
PostgreSQL, API, navegador y negativos. Pendiente: la aceptación conjunta humana
de Identidad (#9) y la revisión manual con tecnologías de asistencia. Seguimiento
opcional registrado, no bloqueante: un endpoint de estado por `operation_id` para
reconciliar una escritura incierta descartada.

## Concesión y límites

El perfil `technical-support` reutiliza el usuario canónico, las membresías y
las transacciones auditadas existentes. Requiere ticket, motivo, inicio y fin
explícitos. El ticket admite de 1 a 120 letras ASCII, números, punto, guion,
guion bajo o barra; no es un campo para contraseñas ni documentos personales.
La aprobación personal la obtiene y registra el Administrador general. Apollo
no sustituye esa comprobación por un circuito electrónico de aprobación.

Soporte exige MFA y solo recibe `technical.diagnostics.view`. No recibe consulta
comercial, finanzas, auditoría general, gestión de usuarios, aprobación gerencial
ni recuperación MFA de terceros. Su vigencia termina en el instante de fin,
sin esperar mantenimiento. Revocar conserva la membresía, el ticket y el
historial; una sesión sin otro acceso vigente se invalida en la siguiente petición.

La autoridad y el reloj se comprueban después de los bloqueos transaccionales.
Un administrador temporal no puede conceder acceso que exceda su propio mandato.
No hay autoasignación; soporte y perfiles de negocio no se convierten entre sí
dentro de una misma concesión. Otro acceso requiere una concesión explícita.

Cada cambio usa `operation_id` y `expected_revision`. Ticket y vencimiento forman
parte del comando; cambiar el ticket de un reintento genera conflicto. Una
repetición idéntica devuelve el resultado original y no restaura revisiones ni
duplica evidencia. Los comandos de perfiles anteriores conservan su fingerprint.

## API y compatibilidad

Las operaciones publicadas de Identidad conservan sus esquemas y sus cinco
perfiles de negocio. El directorio/contexto anterior no expone las concesiones
de soporte. Las nuevas operaciones tienen esquemas `Support*` independientes,
en el mismo documento OpenAPI v1:

| Método y sufijo de `/api/apollo/v1/identity/support` | Uso |
|---|---|
| `GET /` | Concesiones propias de soporte vigentes, con ticket y fin |
| `POST /memberships` | Conceder soporte a una cuenta ya vinculada |
| `PATCH /memberships/{id}` | Revisar o revocar esa concesión |
| `POST /users/invite` | Invitar una identidad canónica nueva para soporte |
| `GET /memberships` | Directorio administrativo de soporte |
| `GET /memberships/{id}/history` | Historial administrativo de la concesión |

Las operaciones administrativas requieren la membresía autorizada del
administrador y su MFA; las mutaciones conservan CSRF, origen y límite de intentos.
El técnico solo consulta sus concesiones. No se incorporan paquetes ni roles
globales upstream. Los esquemas generados y la documentación deben comprobarse
contra el contrato del commit base protegido; no se relaja el verificador.

## Interfaz y sesión real

El Administrador general encuentra **Administrar soporte temporal** dentro del
área de Administración. Puede invitar una cuenta canónica nueva, conceder soporte
a un ID ya vinculado al operador y revisar, revocar o reactivar una concesión.
La interfaz exige ticket, fin y motivo con constancia de aprobación personal.
Presenta los datos para revisar antes de enviar; el servidor vuelve a comprobar
el alcance y la vigencia del administrador. Las fechas se introducen en
`America/Santo_Domingo`, conservando segundos e instantes inequívocos.

Un resultado incierto conserva la intención original y su `operation_id`.
Únicamente un reintento explícito puede reenviar esa misma operación. Un conflicto
de revisión no la actualiza automáticamente; hay que consultar el directorio.
Un `429` canónico (`too_many_attempts`) lo emite el límite de la ruta antes de ejecutar la
escritura, así que no puede haber aplicado nada. Si ningún intento anterior tuvo un resultado
desconocido, es un rechazo reintentable: se puede cerrar la revisión o reintentar la misma
intención y el mismo `operation_id`, y no se bloquea la navegación. Si un intento anterior
quedó incierto, ninguna respuesta de error (`403`, `404`, `409`, `422`, `429`, `5xx` ni red)
libera el bloqueo: el servidor comprueba actor y destinatario antes de buscar la operación y
esos códigos pueden venir del enrutamiento u otro registro, así que no prueban que no se aplicó.
Solo un `200` validado contra la intención original, o la acción explícita y confirmada
«Descartar y revisar en el directorio», libera la operación y recarga el directorio de
soporte; invitar, conceder y revisar siguen deshabilitados hasta que esa recarga termine
con éxito (si falla, se ofrece reintentarla). Esa recarga no confirma el resultado: una
escritura todavía en curso podría reflejarse después, por lo que un aviso persistente,
descartable y que desaparece al iniciar un cambio nuevo indica revisar de nuevo el directorio
y el historial antes de repetirlo. El control de revisión del servidor (409 por revisión) y la
comprobación de correo duplicado protegen frente a un cambio basado en una foto
desactualizada; un endpoint de estado por `operation_id` queda como mejora futura; esta última advierte que pudo
aplicarse y que debe verificarse en el directorio. «Cerrar sesión» exige esa misma confirmación
durante un resultado incierto y queda bloqueado mientras se envía.
Mientras una concesión se envía o su resultado es
incierto, el selector de modo, el perfil y las áreas quedan deshabilitados para no
desmontar el editor ni perder el ID de operación.
El editor de concesiones de soporte y la recuperación MFA son excluyentes: mientras uno
está abierto, el otro queda deshabilitado con una explicación y hay que cerrarlo primero.
Si la concesión vence antes de abrir la recuperación, se anuncia el vencimiento y el foco
pasa al control de actualizar el directorio.
Una cuenta cuya única membresía es de soporte vigente puede recibir la autorización de
recuperación MFA desde su fila del directorio de soporte, con el mismo flujo y las
mismas comprobaciones que el directorio de negocio.
La intención se conserva en memoria mientras el editor permanece abierto. Si se
abandona o recarga la pantalla, hay que consultar directorio e historial antes de
preparar otro cambio; no se guardan datos de soporte en el almacenamiento del navegador.
El historial administrativo muestra las revisiones y los valores anteriores y
nuevos del ticket, habilitación, sucursal y vigencia. No hay borrado de historial.

El técnico entra por `/soporte`, con la misma autenticación canónica y MFA.
**Diagnóstico de acceso técnico** solo comprueba conexión, autorización, alcance,
ticket y fin de su propia concesión; no es un visor de logs, métricas generales,
configuración del servidor ni información comercial. Una cuenta sin concesión vigente (`403 access_denied`) ve un estado vacío, no un error.
El selector muestra una
concesión a la vez. El cliente descarta respuestas obsoletas, vuelve a consultar
al recuperar foco y retira el resultado ante un rechazo o el vencimiento conocido.
Un `401` vuelve a comprobar la sesión mediante una lectura; no reenvía credenciales
ni escrituras. La denegación real sigue ocurriendo en el servidor en cada petición.

Las seis operaciones nuevas tienen un adaptador TypeScript y validadores propios.
Las escrituras reutilizan el transporte administrativo con límite de tiempo,
CSRF y tratamiento de incertidumbre. El paquete adicional, que solo puede ser
nulo en soporte, se omite del cuerpo: no existe un paquete de negocio para soporte.
Los perfiles y validadores de los contratos anteriores no se amplían.

## Comandos y límites de aceptación

```text
node scripts/verify-identity.mjs unit
node scripts/verify-identity.mjs quality
node scripts/verify-identity.mjs integration
npm --prefix tools/api-contracts run verify
node scripts/verify-session-auth.mjs integration support
node scripts/verify-session-auth.mjs integration support-ui
node scripts/verify-session-auth.mjs integration contracts
node tools/api-contracts/check-compatibility.mjs <SHA del commit base>
```

La suite de integración usa PostgreSQL desechable y el kernel HTTP real de
Laravel. Sus peticiones simulan una autenticación completada: no prueban por sí
solas contraseña, cookies, entrega de invitación ni MFA en un navegador.
Los diagnósticos `support` y `support-ui` usan cookies, CSRF y servidor reales,
PostgreSQL desechable y correo SMTP exclusivamente en loopback. Ejercitan
invitación con entrega única, elección de contraseña, MFA, límites de permiso,
revocación y vencimiento; el segundo usa el build producido por `verify` y
comprueba revisión, incertidumbre/reintento, historial, teclado, AA automatizada,
consola/red y anchos 320/768/1024/1440. Sus capturas ocultan los detalles de las
cuentas. Las preferencias de color del navegador no equivalen a aceptar los
temas de apariencia (PR #130, integrada). AA automatizada no sustituye la
validación manual completa con tecnologías de asistencia.

El modo `contracts` incluye el recorrido de soporte dentro de la suite HTTP
completa y comprueba solicitudes aceptadas y respuestas contra OpenAPI.
Los modos parciales no sustituyen esa regresión. Según
[ADR-0025](../decisions/0025-hosted-ci-with-budget-controls.md), GitHub Actions
acredita la integración de la revisión exacta mediante `ci-required`; el
enrutador `scripts/ci/changed-areas.mjs` envía el código de Identidad y sus
pruebas al área `core`, `apps/backoffice` y el contrato a `frontend` y `core`.
Antes del push solo se ejecutan los filtros rápidos y las pruebas unitarias de
[validación local](local-validation.md). La revisión y el CI de
PR #133 se completaron antes de fusionarla; la aceptación conjunta humana de #9
sigue pendiente.

La matriz de autorización administrativa
([authorization-matrix.md](authorization-matrix.md)) cubre también a un
técnico temporal con MFA: las ocho operaciones administrativas ordinarias, con su
propia concesión y con la del administrador, y las cinco áreas de trabajo
devuelven `403`, sin cambiar usuarios, membresías, auditoría ni factores.
Su única lectura autorizada es `GET /api/apollo/v1/identity/support`, que lista
sus propias concesiones.
La migración descendente elimina la columna del ticket; un rollback de una
instalación usada requiere el procedimiento de backup/restore aprobado, sin
confundir la regresión de esquema en fixtures con recuperación de datos reales.
