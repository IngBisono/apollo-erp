# Identidad: avance e historial de M1

Este documento conserva el historial de los incrementos de Identidad (APOLLO-020, #9) y separa el estado actual de ese historial. Los apartados posteriores a «Estado actual» describen el límite de cada incremento en su fecha; cuando contradicen el estado actual, prevalece este.

## Estado actual (2026-12-02)

En `main` están integrados todos los incrementos funcionales de Identidad: sesión, MFA, recuperación de contraseña, administración y consultas, interfaz de contexto, recuperación MFA personal completa (inscripción #116/#118/#119, pantalla de autorización administrativa #126), rescate local del propietario (dominio #120, registro #121, auxiliar Windows #122, autoridad OS #123, ejecutor y entrega privada #132), mantenimiento periódico acotado de desafíos MFA (#129), matriz de autorización con negativos API/navegador (#131) y soporte técnico temporal (#133). La auditoría CP2 del 2026-12-02 no halló brechas funcionales ni de pruebas; el CI hospedado cubre estos flujos (`core`, `core-http`, `browser`, `frontend`, `baseline-windows` cuando cambia `owner_policy`, `ci-required`).

Límites que se conservan: no hay entrypoint de producción ni cuentas reales; la composición completa del rescate con PostgreSQL se ejecuta en Linux (Windows tiene prueba local del flujo completo y en CI solo `unit/host/delivery`); AA automatizada no sustituye la revisión manual con lector de pantalla ni la aceptación visual de apariencia.

Pendiente de APOLLO-020: la aceptación conjunta humana de #9 (checklist de cierre, aceptación visual y comprobaciones manuales de la auditoría). Ninguna PR parcial cierra #9.

## Cliente de cambios administrativos

`apps/backoffice/src/api/administration-write-api.ts` consume los contratos v1 ya publicados para invitar, crear una concesión y revisar/revocar una concesión. No añade endpoints ni toca tablas de otros módulos.

- La cabecera identifica la concesión seleccionada y cada escritura exige CSRF y cookies de mismo origen. La autorización definitiva, el alcance, la prohibición de autoelevación y la delegación siguen siendo responsabilidad del backend.
- El caller conserva el mismo `operation_id` para la misma intención. El cliente no genera identificadores, no repite llamadas automáticamente y no cambia silenciosamente `expected_revision` después de un conflicto.
- Cada resultado debe corresponder al operador, concesión, perfil, sucursal, vigencia, revisión y condiciones solicitadas. La invitación acepta únicamente el usuario y fecha inicial generados por el servidor, no una proyección arbitraria de credenciales/contactos.
- Entrada y contexto se copian antes de esperar la respuesta. Una modificación posterior del objeto del caller no cambia el resultado que puede validarse.
- Un timeout, interrupción después del envío, 5xx o respuesta ajena al contrato deja el resultado incierto. No se debe iniciar una nueva operación para repetirlo: primero se consulta y/o se repite explícitamente la misma intención con el mismo UUID. Un rechazo 4xx conforme al contrato no se presenta como éxito.
- Errores no muestran cuerpos del servidor, secretos, mensajes de transporte ni razones de aborto. Los datos administrativos y CSRF permanecen en memoria; no se usa almacenamiento persistente del navegador.

Pruebas: `npm test` y `npm run verify` desde `apps/backoffice`. Las nuevas pruebas del adaptador ejercitan solicitudes reales `Request` del cliente generado y controles negativos; no sustituyen la prueba HTTP/PostgreSQL ni la validación de una pantalla.

## Historial: pendientes al inicio de la recuperación MFA

Los pendientes siguientes eran los vigentes en su fecha; véase «Estado actual» para su resolución. La pantalla de recuperación de contraseña está integrada mediante PR #103; véase
`password-recovery.md`. La recuperación tras perder todos los factores está
aprobada en [ADR-0021](../decisions/0021-personally-verified-mfa-recovery.md).
Sus casos nativos y la autorización administrativa HTTP están integrados; PR #116
verifica constancia personal, revocación atómica, aislamiento y reconciliación sin
secreto. La inscripción posterior HTTP quedó integrada mediante PR #118, tras
revalidación local completa y cuatro controles CI. El cliente web y formulario
de inscripción personal quedaron integrados mediante PR #119, con navegador
real y cuatro controles CI; no certifican recuperación completa. Véase
[recuperación MFA](mfa-recovery.md).
El dominio y persistencia del rescate del propietario están integrados mediante
PR #120, con PostgreSQL normal/cacheado, multiproceso y cuatro controles CI; véase
[avance y límites](owner-mfa-recovery.md). El ancla opcional e inmutable de policy
quedó integrado mediante PR #121, con PDO/permisos y regresiones; no certifica OS.
La [autoridad OS de lectura](local-owner-policy.md) tiene pruebas locales de
contrato y host Windows, con revisión independiente; la aceptación Linux se
verifica en CI. El auxiliar Windows se integró mediante PR #122 y la autoridad
mediante PR #123. En ese momento el ejecutor y la entrega privada no existían
(integrados después mediante PR #132). Entonces seguían pendientes la interfaz
administrativa de autorización (PR #126), el rescate local (PR #132), la limpieza
periódica (PR #129), el soporte técnico temporal (PR #133) y las pruebas negativas
completas API/UI y de segregación financiera (PR #131 y #133). La aceptación
conjunta permanece en el ledger original de M1; los incrementos históricos
siguientes no sustituyen esos criterios.

El primer incremento de ADR-0021 define únicamente contratos de dominio:
`MfaRecoveryAuthorization` valida constancia, revisión y autoridad del perfil;
`MfaRecoveryGrant` conserva solo el hash de una autorización personal, ligada a
usuario/operador/revisión, de un uso y con diez minutos de vigencia. Sus pruebas
unitarias cubren límites, alteraciones y consumo. No introduce migraciones,
endpoints, recuperación automática ni cambios a sesiones/factores. La exclusividad
de la cuenta, MFA real del administrador, persistencia y revocación atómica deben
comprobarse en el siguiente incremento; no están garantizados por estos objetos.

El incremento de persistencia agrega `MfaRecoveryState` y `MfaRecoveryStore`, con
tablas propias para revisión/bloqueo de la cuenta canónica y autorizaciones personales
hasheadas. Reutiliza la transacción y el orden de locks de administración de membresías;
las escrituras requieren ese contexto y revisión esperada. El consumo es condicional
y único, conserva microsegundos y se revierte si falla la transacción. La constancia y
la intención permanecen junto al grant; la consulta de replay devuelve solo metadata,
nunca el token. Una membresía ajena, incluso inactiva/histórica o añadida después,
impide guardar o consumir el grant. No duplica usuarios ni cambia el núcleo Aureus.

Las pruebas PostgreSQL usan cuentas sintéticas, un segundo proceso PHP realmente
bloqueado, controles positivos/negativos y rollback de migración sin borrar usuarios.
El provisionador dedicado concede permisos explícitos sobre estas dos tablas; el rol
runtime no recibe DDL. Este incremento **no habilita recuperación**: no tiene endpoints,
desafío persistente de inscripción, revocación de sesiones/factores ni rescate local.
El incremento posterior liga el fingerprint de sesión a la revisión canónica y
rechaza login e inscripción ordinaria mientras la recuperación esté pendiente.
Laravel conserva la validación de contraseña/MFA; el lock del usuario protege
también consumo de códigos y rehash. Login, desafío de inscripción, activación y
revocación de otras sesiones capturan su fingerprint bajo ese lock, y escribir la
prueba en sesión no lo vuelve a calcular con una revisión más reciente. La
validación relee credenciales canónicas para no confiar en un guard antiguo.

Cambiar contraseña no libera el bloqueo MFA. Las sesiones anteriores permanecen
inválidas después de retirar pending; al desplegar este nuevo formato de prueba,
las sesiones del formato previo necesitan iniciar sesión otra vez. Las pruebas
ejercitan HTTP/PG reales, snapshots de credenciales y estado simulado begin/finish;
no representan autorización personal ni recuperación de factores completa. Los
intercalados de autenticación son secuenciales, no pruebas de carrera multiproceso.
El flujo no podrá habilitarse hasta integrar y probar autorización HTTP/UI,
consumo/challenge atómico, inscripción personal y rescate local; M1 sigue abierto.

## Caso de autorización personal MFA

`MfaRecoveryAdministration` coordina la transición bajo el mismo lock
operator-first y usuarios ordenados de administración. Un puerto pequeño,
`MfaRecoveryCredentials`, mantiene Request, modelos y sesiones del framework
fuera de Application. Su adapter se resuelve por request, nunca como singleton:
revalida dentro del lock la prueba canónica MFA del aprobador, usuario y operador.
El dominio exige administrador global vigente y distinto del beneficiario.

La cuenta afectada debe ser activa, vigente y exclusiva del operador, incluida
toda historia de concesiones ajenas. La revisión esperada evita sobrescribir otra
recuperación y deja espacio para la revisión de su posterior finalización.
Revocar secreto/códigos anteriores, rotar remember credentials, eliminar sesiones,
incrementar pending/epoch y guardar grant/constancia es una sola transacción.
Un fallo de auditoría revierte también sesiones y factores. No se cambian perfiles,
alcances, contraseña ni datos del usuario. El adapter conserva casts canónicos
pero omite hooks de sincronización de partners para esta operación de seguridad.

La primera respuesta incluye una autorización aleatoria de 32 bytes para entrega
personal; el caller no debe registrarla ni enviarla por correo. El store conserva
solo su hash. Replay del mismo actor e intención devuelve metadata y vencimiento
original, con token nulo, sin repetir la revocación. Una nueva autorización personal
incrementa epoch y vuelve inválida la anterior; nunca libera pending. Aunque una
solicitud en vuelo vuelva a escribir una sesión eliminada, el fingerprint anterior
sigue denegado por el bloqueo y la revisión canónica.

Las pruebas del caso usan PostgreSQL real normal/cacheado, constancia, rollback,
replay, roles, sesión vencida/no-MFA/cambiada, operador, identidad compartida activa
e inactiva y revisión límite. Simulan una prueba MFA ya completada del aprobador;
no sustituyen una autorización con login/TOTP y cookies reales. No hay endpoint,
pantalla, consumo/challenge personal, nueva inscripción ni rescate del propietario
en este incremento (histórico: esos flujos se integraron en PR #116, #118, #119, #126 y #132).

## Inicio persistente de recuperación MFA

El incremento HTTP posterior publica la consulta mínima y autorización personal
administrativa descritas en [mfa-recovery.md](mfa-recovery.md). Usa la sesión real
del aprobador con MFA, contratos v1 y el mismo caso transaccional. La inscripción
HTTP/UI y el rescate local estaban pendientes en ese incremento (integrados en PR #118, #119 y #132): la autorización no los sustituye.

`MfaRecoveryChallengeStart` valida contraseña canónica más autorización personal
vigente, bajo el mismo orden de locks. Captura el instante después de validar la
contraseña y exige estado pendiente, revisión actual y cuenta exclusiva del
operador. Consume la autorización y guarda el desafío en una sola transacción;
un fallo de inserción conserva la autorización sin consumir. La revisión única
impide crear un segundo desafío con la misma autorización, incluso entre procesos.

El desafío dura cinco minutos y queda ligado a usuario, operador, revisión,
fingerprint canónico y hash de sesión. Usa el generador TOTP de Filament y cifrado
canónico; no guarda la autorización ni el secreto en claro. Iniciar este paso no
activa MFA, no autentica ni modifica permisos. El hash de sesión debe producirlo
el adapter confiable, nunca un campo enviado por el cliente.

`pruneChallenges` retira solo el cifrado vencido o completado; conserva metadata,
constancia, cuenta y bloqueo pendiente. Existe la operación de limpieza, pero su
ejecución periódica no estaba conectada en ese incremento (integrada mediante PR #129). Abandonar o vencer el desafío no
restaura el grant: requiere otra autorización personal.

La suite `node scripts/verify-identity.mjs integration` usa PostgreSQL normal y
cacheado, negativos, rollback real, migración reversible y dos procesos con
espera de lock observada. `node tests/identity/mfa-recovery-challenge-runtime.mjs`
comprueba el migrador y permisos efectivos del rol dedicado sin conceder DDL;
es un probe sintético, no certificación de release. El contexto de sesión aquí
es simulado. En ese incremento faltaban confirmación TOTP, HTTP/UI, autorización
con MFA real, limpieza periódica y rescate del propietario; todos están integrados
(PR #114, #116, #118, #119, #126, #129 y #132).

## Confirmación nativa de recuperación MFA

`MfaRecoveryChallengeConfirm` exige el desafío propio vigente, revisión/grant
consumido, fingerprint canónico y cuenta exclusiva del operador. El TOTP lo
verifica Filament. Cada desafío conserva cinco intentos en PostgreSQL: un código
inválido confirma su contador antes de devolver el rechazo; otra sesión o
contexto no gasta los intentos de la víctima. El quinto intento todavía puede
ser válido; después de agotarlo hace falta otra autorización personal.

La confirmación guarda factores y códigos nuevos en el usuario canónico, usando
casts cifrados y hashes del framework, finaliza el epoch y retira pending,
borra ciphertext del desafío y registra `mfa_recovered` en una sola transacción.
Conserva permisos y contraseña. Un fallo de auditoría revierte esos cambios y
el intento. El fingerprint final se captura dentro de la transacción, después
de activar MFA y avanzar la revisión. Los códigos se devuelven una sola vez;
replay no los regenera ni revela. El caso todavía no crea una sesión por sí solo.

Las pruebas PostgreSQL normales/cacheadas ejercitan TOTP real, contexto ajeno,
expiración, intento final, agotamiento, rollback y posterior recuperación del
mismo desafío, además de dos procesos con espera de lock observada y un único
evento final. El probe dedicado comprueba migración/default del contador y
permisos de tabla sin DDL. Los contextos de sesión siguen simulados.

El rollback probado usa cache database. Con Redis, el marcador anti-reuso de
Filament puede sobrevivir al rollback de PostgreSQL y exigir el siguiente TOTP;
esa composición aún necesita verificación. No se certifica rollback de Redis.
En ese incremento estaban pendientes HTTP/cookies/UI, autorización MFA real del
aprobador, rescate local, limpieza periódica y soporte temporal (integrados en
PR #116, #118, #119, #126, #129, #132 y #133). Permanece pendiente la aceptación
conjunta humana de M1.

## Formularios administrativos

`AdministrationWorkspace` combina el directorio autorizado con invitación de cuenta y alta/revisión/revocación de concesiones. La selección de cuenta existente proviene del directorio, sin copiar datos de contacto al contrato de concesión. Revocar una concesión no desactiva al usuario ni sus demás perfiles.

Al abrir el editor, el foco por teclado pasa a su encabezado. Al cerrarlo vuelve al control que lo abrió, si sigue disponible dentro del mismo workspace; si desapareció o no acepta foco por estar deshabilitado, permanece en ese workspace. No se retiene un nodo desconectado ni se enfoca otra sesión o área.

La edición prepara una intención inmutable y exige confirmación explícita antes del envío. Un resultado incierto conserva UUID y contenido para un reintento manual idempotente; un conflicto no incrementa la revisión por cuenta propia. Un cambio de perfil o CSRF retira el editor anterior y aborta su solicitud. Las fechas se muestran en `America/Santo_Domingo` y se envían con desplazamiento UTC explícito conforme al contrato v1.

El foco entra al encabezado del editor al abrirlo. Al cerrar, vuelve a la acción
equivalente del mismo workspace, incluso si guardar recreó el directorio; si ya
no existe o está deshabilitada, usa el contenedor como alternativa. Una respuesta
lenta del directorio no toma el foco mientras el editor esté abierto.

Un rechazo contractual `403 access_denied` puede corresponder al destinatario del cambio, no a la pérdida del permiso del administrador. El editor bloquea nuevas escrituras y revalida el acceso al directorio: si sigue autorizado, muestra el rechazo sin expulsarlo; si no puede verificarlo, retira el contexto. Nunca reenvía el cambio ni ajusta su revisión automáticamente.

Las pruebas del formulario incluyen preparación sin escritura, altas y revocaciones, conflictos, duplicación de clics, denegaciones, rotación de sesión y respuestas tardías. El escenario `administration-changes-browser.mjs` comprueba PostgreSQL/HTTP reales, respuesta alterada después de una invitación aplicada y repetición idempotente, además del rechazo real de una modificación sobre el propio administrador. Su mera existencia no prueba ejecución: el cierre exige evidencia vigente de `node scripts/verify-session-auth.mjs integration ui`, accesibilidad, consola/red y revisión visual. Este incremento no completa M1.
## Inscripción MFA desde el navegador

La pantalla `/access` permite iniciar una configuración MFA con credenciales verificadas, sin autenticar al usuario antes de confirmar el código TOTP. Usa los contratos de sesión publicados, CSRF rotado y cookies de mismo origen; no agrega endpoints ni dependencias.

La clave pendiente se retira al vencer los cinco minutos, cambiar de pantalla/contexto o quedar incierto el resultado. Contraseña y código se vacían al enviar. El servidor conserva la autoridad sobre elegibilidad, vigencia y límites. Solo un `invalid_code` contractual permite corregir el código antes de vencer; no se reintenta automáticamente una configuración o confirmación.

Al enviar la confirmación se oculta inmediatamente la clave pendiente. Si el servidor confirma válidamente después del límite visual, se muestran sus códigos de recuperación; ocultar la clave no cancela ni repite una operación ya enviada. Los campos de correo no imponen una segunda gramática HTML: la validación RFC definitiva sigue en Laravel.

Después de activar MFA, los ocho códigos de recuperación se muestran una sola vez y se requiere confirmar que fueron guardados. No se almacenan en localStorage/sessionStorage, URLs ni logs. Si el servidor activó MFA pero la respuesta se perdió, se verifica explícitamente la sesión; no se revelan otra vez los códigos ni se repite la activación.

Las pruebas unitarias cubren contrato, expiración, incertidumbre, cancelación y respuestas tardías. La prueba de navegador usa PostgreSQL/HTTP reales y una zona dominicana en la base, valida almacenamiento cifrado/hash, códigos de un uso, respuesta alterada tras una confirmación real, teclado, cuatro tamaños y controles automatizados A/AA. Las capturas enmascaran secretos. Esto no completa la recuperación tras pérdida de todos los factores ni certifica todo M1.

## Entrega local de acceso

El runtime dedicado puede publicar la capacidad de configuración `apollo.local_delivery`, con exactamente `origin`, `smtp_host` y `smtp_port`, después de validar su entorno privado y binding de base. Identidad acepta esa excepción únicamente en `local`, `preview` o `staging`, con origen HTTP en `127.0.0.1` y puerto explícito, coincidente con `app.url` y `apollo.frontend_origin`; SMTP debe ser el mismo host y puerto entero. No basta declarar un entorno preview para habilitarla.

La capacidad permite probar invitaciones y recuperación contra un receptor SMTP local propio, sin correos externos. Sin ella, permanecen las reglas anteriores: origen HTTPS y TLS verificado para SMTP remoto. La cola cifrada, token canónico, autorización y auditoría no cambian. La suite de transporte prueba capacidades ausentes/manipuladas, origen distinto, puerto inválido, host remoto y rechazo en producción; la verificación dedicada debe probar también la entrega real.
