# Recuperación MFA con verificación personal

Decisión aprobada: [ADR-0021](../decisions/0021-personally-verified-mfa-recovery.md).
Estos incrementos publican autorización administrativa e inscripción HTTP tras
entrega personal.

**Estado actual (2026-12-02):** el flujo completo está integrado en `main`:
autorización administrativa HTTP, inscripción posterior (PR #116/#118), interfaz
de inscripción (PR #119), pantalla para emitir la autorización administrativa
(PR #126), limpieza periódica acotada de secretos cifrados (PR #129) y rescate
local exclusivo del propietario (PR #120-#123 y #132; véase
[avance del propietario](owner-mfa-recovery.md)). La auditoría CP2 lo confirmó con
pruebas HTTP, de navegador y PostgreSQL ejecutadas en CI. Pendiente: la
aceptación conjunta humana de #9 y la revisión manual con lector de pantalla. No
habilitar el flujo con cuentas reales sin esa aceptación. Los apartados siguientes
conservan el historial de cada incremento; sus frases sobre trabajo «pendiente»
se refieren a su fecha y están resueltas según este estado.

## Contrato administrativo

El Administrador general inicia sesión con MFA y selecciona una concesión vigente
sin límite de sucursal. La verificación de identidad ocurre personalmente fuera
del ERP. El sistema registra su constancia; no demuestra que la verificación
humana fue correcta. Motivo y referencia no deben contener documentos, secretos
ni contraseñas.

- `GET /api/apollo/v1/identity/users/{user}/mfa-recovery`: devuelve únicamente
  `user_id`, `revision` y `pending`. No crea estado, no expone factores o grants.
  Requiere `X-Apollo-Membership`; no admite filtros. Una identidad desconocida,
  inactiva, sin concesión vigente o con cualquier historia de otro operador se
  rechaza sin revelar cuál condición falló.
- `POST /api/apollo/v1/identity/mfa-recovery/authorizations`: recibe
  `operation_id`, `user_id`, `expected_revision`, `reason` y `evidence_reference`.
  Exige sesión, MFA vigente, contexto y CSRF. Actor, operador y momento los fija
  el servidor; no admite autorización propia ni administración solo de sucursal.
  Los enteros son números JSON, no texto, fracciones ni booleanos.
  El motivo admite texto multilínea pero no NUL; la referencia no admite
  caracteres de control. La misma validación se conserva en el dominio.

Se reutiliza el caso nativo transaccional: revocar factores/sesiones, rotar
credenciales recordadas, avanzar revisión, bloquear acceso y guardar constancia
ocurren juntos. Un fallo no deja una cuenta parcialmente revocada. Contraseña,
perfiles y permisos permanecen intactos.

La primera respuesta privada y `no-store` muestra una autorización aleatoria de
un uso, válida diez minutos, destinada a entrega personal. La base guarda solo
su hash. No se envía por correo ni aparece en URLs, métricas o historial.

Un replay del mismo actor, UUID e intención devuelve la revisión y caducidad
originales, `replayed=true` y token nulo. Cambiar la intención o usar una revisión
obsoleta devuelve conflicto. Si se perdió la primera respuesta, repetir el UUID
sirve para reconciliar el resultado, **no** para recuperar el secreto. Se debe
renovar la verificación personal y emitir una autorización nueva con UUID nuevo
y revisión consultada; pending nunca se retira por esa renovación.

El replay de una operación ya confirmada se puede reconciliar incluso si después
la cuenta fue desactivada o adquirió una membresía de otro operador. Devuelve
solo el recibo histórico propio, no su estado actual; nunca vuelve a revocar,
emitir token o habilitar la recuperación. Sigue exigiendo autoridad y MFA vigentes
del aprobador original. Toda autorización nueva, consulta actual, inicio y
confirmación conservan la denegación de cuentas ajenas/compartidas o inactivas.

## Inscripción tras entrega personal

El usuario obtiene una sesión anónima y CSRF mediante `GET /api/apollo/v1/session`.
`POST /session/mfa/recovery/start` recibe únicamente `email`, `password` y
`authorization_token`, nunca operador, usuario ni permisos. Contraseña sola no
sirve. El caso canónico consume el grant y crea el desafío bajo lock en una misma
transacción, después de validar identidad activa/exclusiva, revisión y vigencia.
El ID de sesión se rota y el desafío se liga a su HMAC. Solo el servidor conserva
las coordenadas del desafío; no guarda el token ni el secreto en esa sesión.

Las denegaciones de cuentas desconocidas y credenciales incorrectas atraviesan
el `Timebox` canónico de Laravel con el mismo mínimo de 200 ms del login, sin
salida anticipada. Es una mitigación de diferencias temporales de validación,
no una promesa de latencia constante de red, base o hash bajo cualquier carga.

La primera respuesta privada muestra el secreto para configurar el autenticador
y `expires_in=300`, sin autenticar. Tras una respuesta perdida no se repite
automáticamente: el grant pudo consumirse y debe renovarse la verificación
personal. Ninguna consulta recupera el secreto.

`POST /session/mfa/recovery/confirm` recibe exclusivamente un `code` TOTP de seis
dígitos. El desafío vigente de esa sesión conserva un presupuesto persistente de
cinco intentos incorrectos; otra sesión, identidad compartida, cambio de contraseña,
renovación de autorización o caducidad lo invalida. Activación, revisión, retiro
del bloqueo y auditoría son atómicos. La sesión nueva usa el fingerprint capturado
durante el commit, no una revisión reconstruida posteriormente. Se muestran una
sola vez ocho códigos nuevos; contraseña y permisos permanecen intactos.

Si se perdió esa confirmación, consultar la sesión o iniciar sesión con el nuevo
autenticador no vuelve a entregar los códigos. Cancelar mediante logout abandona
la sesión, pero no libera pending ni devuelve el grant a estado reutilizable.
Los desafíos caducados requieren renovación personal; no hay fallback por correo.
La limpieza periódica de sus secretos cifrados quedó integrada después mediante PR #129 (`identity-maintenance.md`).

## Verificación y límites

### Interfaz de inscripción personal

Desde `/access`, «Recuperar acceso MFA» abre un flujo distinto de «Configurar MFA».
Exige correo, contraseña y autorización entregada personalmente. El formulario
vacía contraseña y autorización antes de enviar y no las conserva en estado React,
storage, URL o logs. El cliente utiliza exclusivamente los contratos generados
`startRecoveryEnrollment` y `confirmRecoveryEnrollment`, sin campos de autoridad.

El panel y la máquina de estados se comparten con la inscripción inicial. Retiran
el secreto al vencer, salir, cambiar API o quedar incierto el resultado. Solo un
`invalid_code` contractual permite corregir explícitamente el TOTP. No hay reintento
automático, ni recuperación por correo, ni devolución del grant consumido al salir.
Tras vencimiento o consumo incierto se solicita nueva autorización personal;
consultar la sesión no vuelve a entregar claves o códigos.

Los ocho códigos nuevos requieren reconocimiento explícito antes de continuar.
Una confirmación ya enviada se reconcilia con la respuesta válida del servidor,
incluso si llega después del límite visual; el panel no vuelve a mostrar la clave
pendiente mientras espera. Una respuesta perdida solo habilita consultar la sesión.

Las pruebas `mfa-recovery-api.test.ts` y `mfa-recovery-enrollment.test.tsx` cubren
contratos y componentes. El escenario `mfa-recovery-browser.mjs`, dentro de
`node scripts/verify-session-auth.mjs integration ui`, usa un aprobador con TOTP,
autorización HTTP real, cookies/PostgreSQL, factores canónicos, permisos intactos,
códigos de un uso, teclado, axe A/AA y cuatro anchos. Sus capturas enmascaran
secretos. La respuesta perdida se representa alterando el payload después de una
mutación real, no cortando una conexión TCP. Su existencia no certifica ejecución
ni accesibilidad completa con lector de pantalla.

En este incremento la pantalla para emitir la autorización administrativa aún no
existía (integrada mediante PR #126); esta interfaz solo recibe la autorización
ya entregada. El rescate local (PR #132), la limpieza periódica (PR #129) y el
soporte temporal (PR #133) se integraron después; permanece pendiente la
aceptación conjunta humana de M1.

### Adaptador administrativo

`createMfaAdministrationApi` consume los contratos generados de consulta de estado
y autorización. Valida la membresía administrativa global, intención exacta,
límites UTF-8, objetivo/revisión y coherencia del recibo. Un replay histórico
caducado puede consultarse, pero nunca devuelve el token. La pantalla local
retira cualquier autorización visible al vencer, salir o cambiar de contexto.
Motivo y referencia se rechazan si tienen espacios periféricos; el cliente no
recorta ni modifica silenciosamente la intención que se quiere autorizar.

Cada llamada tiene un límite de 15 segundos y no se repite automáticamente.
Tras perder una respuesta, conserva la misma operación para reconciliar; no crea
otro UUID ni asume que el cambio falló. Una respuesta inválida o 5xx conserva el
resultado incierto, sin exponer el cuerpo o los detalles de transporte.
`mfa-administration-api.test.ts` prueba estas fronteras con Request/Response y
transporte controlado; no sustituye la aceptación de HTTP real, MFA, navegador
ni de la pantalla administrativa.

`node scripts/verify-session-auth.mjs integration mfa-administration` prepara
PostgreSQL/HTTP/SMTP loopback propios. Usa TOTP y cookies reales del aprobador;
prueba CSRF/origen, otros perfiles, administrador de sucursal, usuario ajeno,
historia extranjera activa/inactiva, constancia y tipos inválidos, rollback de
inserción del grant, replay/conflicto, sesión anterior revocada y bloqueo de
login/inscripción ordinarios. Los snapshots comprueban permisos/contraseña
intactos y ausencia del token en el grant. No envía comunicaciones externas.

Los mismos casos forman parte de la suite completa y del modo de conformidad
HTTP de contratos. La existencia del test no certifica ejecución: los resultados
vigentes se conservan en el ledger de este incremento.

`node scripts/verify-session-auth.mjs integration mfa-recovery` usa PostgreSQL,
cookies/TOTP y APIs canónicas reales para la inscripción posterior. Incluye
controles positivos, CSRF/origen, grant consumido/caducado, desafío de sesión ajena,
cancelación, cambio de contraseña/identidad, límite persistente y rollback de
auditoría. No comunica con cuentas reales ni con servicios de correo externos.

En ese incremento seguían pendientes la aceptación integrada de recuperación con
sesión y autorización personal, la interfaz accesible, la limpieza periódica, el
rescate local exclusivo del propietario y el soporte temporal (integrados en
PR #126, #129, #132 y #133). Permanece pendiente la aceptación conjunta humana.
No habilitar este flujo con cuentas reales hasta su validación completa.

## Pantalla administrativa local

La implementación local se abre desde una cuenta activa del directorio mediante
«Autorizar recuperación MFA». Requiere Administrador general con alcance global
y la capacidad existente; la cuenta propia se excluye usando el identificador
canónico de la sesión. El servidor conserva la autoridad sobre identidad,
operador, MFA y elegibilidad: ocultar un botón no sustituye sus comprobaciones.
La acción solo se ofrece sobre membresías habilitadas y vigentes; se vuelve a
comprobar su periodo al pulsarla para evitar iniciar desde una fila ya vencida.

El formulario consulta el estado vigente y requiere motivo, referencia de la
constancia y reconocimiento de la verificación personal fuera del ERP. Revisar
no autoriza: hace falta confirmar la intención. Un conflicto obliga a consultar
de nuevo y renovar la constancia. Ante un resultado incierto se ofrece
reconciliar explícitamente la misma operación. El servidor busca el UUID antes
de comprobar la revisión del destinatario, por lo que un `409 conflict` en la
reconciliación confirma que esa intención no se aplicó. El administrador puede
cerrar o preparar otra autorización después de consultar el estado y renovar la
constancia. El replay confirma la operación previa con un recibo sin secreto.
El límite de solicitudes rechaza el primer envío antes del controlador y permite
cerrar o preparar de nuevo tras la espera. Si el límite se alcanza al reconciliar,
se conserva el UUID y se espera antes de repetir esa misma operación.
El cierre voluntario, cambio de perfil, actualización de perfiles y navegación a
otra área quedan bloqueados mientras se envía o el resultado permanece incierto,
conservando la intención para reconciliar. El bloqueo se comunica sincrónicamente
antes de enviar la autorización y también se comprueba en los handlers externos;
no depende únicamente del atributo visual `disabled`. Se libera al recibir un
resultado definitivo. La pérdida de sesión o contexto retira el área y sus
secretos. Si el directorio, el historial o los eventos devuelven `403` con una
intención protegida o un recibo abierto, se verifica el contexto. La comprobación
sigue en curso aunque se inicie otra consulta administrativa.

La ventana local del primer código es de diez minutos desde el envío.
Medir desde el envío descuenta de la vigencia del servidor el tiempo de la
solicitud. El cliente usa el reloj monotónico y el de pared.
La medición de pared cuenta la suspensión de la estación y usa diferencias
locales, por lo que un desfase fijo no afecta el plazo. El código se retira si
cualquiera de las dos mediciones llega al límite, si se observa un retroceso
del reloj de pared o si se oculta la página, se cierra el recibo o cambia la
cuenta o el contexto. La respuesta, el render y los eventos de foco, `pageshow`
y visibilidad comprueban el plazo. Mientras el código está visible, el temporizador
comprueba el plazo cada segundo y acorta la última espera al tiempo restante.
Si la estación se reanuda sin eventos de página, el primer
tic retira el código vencido. La suscripción ocurre antes del paint y se limpia
al retirar el código o desmontar la vista. No hay storage,
URL, logs, envío por correo ni copia automática al portapapeles. Entregarlo
personalmente sigue siendo responsabilidad del administrador.

Las unidades cubren el flujo y la ventana entre commit y efectos pasivos; la
prueba de contexto recorre la pantalla real para excluir la propia cuenta y
evitar que controles externos descarten una intención pendiente/incierta. El
helper `tests/identity/mfa-administration-browser.mjs` usa cuentas y sesiones
sintéticas, revocación real, constancia, incertidumbre/replay, axe, teclado y
cuatro anchos. Enmascara códigos antes de capturar imágenes. Su aceptación exige
ejecución real vigente: implementar esos checks no demuestra que ya pasaron ni
completa el rescate local del propietario, soporte temporal o M1.
