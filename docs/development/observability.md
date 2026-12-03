# Observabilidad privada de Apollo

La plataforma responde cuatro preguntas: qué solicitud falló; si su trabajo en cola falló o se reintentó; cuántas solicitudes fallan o tardan; y si el despliegue y su telemetría siguen disponibles.

## Contratos y privacidad

`ObservabilityMiddleware` genera un UUID v4 nuevo para cada solicitud Apollo v1 y devuelve `X-Apollo-Trace`. Ignora identificadores enviados por el cliente. El boundary interior sigue sanitizando errores, incluidos 404/405. No se guardan URL, parámetros, cabeceras, IP, usuario, operador, SQL, clase, stack ni mensaje de excepción.

`TraceContext` conserva `trace_id` y `entry_point` (`api` o `cli`). El payload de cola lleva un sobre versión1 firmado HMAC-SHA256 con la clave privada de aplicación; su validación estricta rechaza cambios, campos adicionales y firmas de otro operador. El payload del trabajo sigue cifrado por el contrato existente `ShouldBeEncrypted`. Una firma inválida crea traza CLI nueva y señal finita `observation.degraded`, sin propagar el dato inválido. El siguiente intento y los reintentos conservan el sobre original. Antes de cada solicitud y cada trabajo, y al volver al bucle/terminar el worker, se reinicia contexto; no se hereda el trabajo anterior.

Los diagnósticos estructurados versión 2 agregan esos dos campos al esquema seguro. Los consumidores sin contexto mantienen versión 1 por compatibilidad. La retención privada usa `storage/app/private/observability`, dos archivos JSONL de máximo 64 KiB cada uno; elimina segmentos cuyo primer evento supera 24 h, al escribir o al ejecutar `apollo:observe`. El supervisor debe ejecutar esa consola periódicamente incluso sin tráfico: la aplicación no borra archivos por sí sola mientras todos sus procesos están apagados. Son archivos de telemetría, no el historial de auditoría del negocio. STDERR sigue siendo una salida segura; el administrador del proceso debe imponer su propia retención al capturarlo. Nunca publicar esos archivos mediante filesystem links.

`api.completed` conserva sus siete campos en respuestas normales y excepciones que escapan; la categoría corresponde únicamente a `exception.reported`. La retención acepta fechas UTC exactas mediante round-trip, tanto al ingresar como al leer el primer registro: rechaza fechas imposibles, formas alternativas y fechas futuras sin normalizarlas, agregarlas ni borrar el segmento corrupto.

Cada escritura prepara y hace flush de un segmento temporal completo antes de
rotar/reemplazar archivos, bajo el mismo lock. Un write parcial o flush fallido
conserva los segmentos vigentes y elimina únicamente su temporal propio. La lectura
valida todos los registros de ambos segmentos acotados, no solo el primero: una
cola JSONL incompleta degrada health y se conserva sin agregar más registros.
`retention-write-failure.php` provoca ambos fallos de I/O controlados mediante una
intercepción exclusiva de pruebas y comprueba conservación, rotación y recuperación.

## RED y health

Si el store RED falla en API o cola se emite `observation.degraded` con contexto técnico seguro; el trabajo no se aborta. Si también falla la retención, el writer realiza únicamente una salida constante por intento al STDERR, sin recursión. Los minutos deben ser enteros canónicos no futuros; fechas inválidas o estados contradictorios de alerta degradan el health, no se normalizan silenciosamente.

Solo la ausencia de `red.json` permite inicializar un store nuevo. Si un archivo
existente queda vacío, se considera corrupción: escrituras y consultas se rechazan,
health devuelve `degraded` y el archivo no se sobrescribe ni borra. Una truncación
no demuestra recuperación del incidente anterior. La regresión `empty-red.php`
prueba ambos casos; la integración prueba también el comando real sobre un
incidente previo y el retorno a ese mismo estado al restaurar su archivo propio.

El store conserva60 minutos con contadores acumulados por cada una de las 17 operaciones API iniciales con etiqueta propia, más las etiquetas finitas `other` y `queue`. El contrato publica 27 operaciones: las 10 posteriores (6 de soporte temporal, `session/mfa/recovery/start|confirm`, `identity/users/{user}/mfa-recovery` e `identity/mfa-recovery/authorizations`) se cuentan en `other` y conservan RED y trazas; una etiqueta propia exigiría cambiar el esquema `red.json` y se registra como mejora opcional. No utiliza identificadores arbitrarios como etiquetas. Duración se mide con `hrtime` monotónico; histogramas acumulados de50,100,250,500,1000,2500,5000ms permiten estimar límites superiores de p50/p95/p99, no promedios. Los errores RED son respuestas5xx o intentos fallidos en cola;4xx no se clasifican como falla técnica.

La actualización de métricas usa un lock exclusivo y reemplazo atómico de archivo propio, máximo256KiB; rechaza corrupción, enlaces y esquemas inesperados. Lecturas, evaluación y escritura eliminan minutos de más de59min; quitar muestras antiguas no cierra un incidente. Evaluación y snapshot se capturan bajo un único lock para que `metrics.alert_active` siempre concuerde con la transición devuelta. `parseObservationReport` es el contrato de lectura estricto publicado para el launcher: rechaza contenido adicional, inconsistencia y salidas mayores de300KiB. Permisos Unix0700/0600 son adicionales al aislamiento de usuario/montaje del despliegue. Windows requiere ACL dedicada fuera de la aplicación; los checks de rutas no equivalen a aislamiento OS.

`apollo:observe` es una consola **privada** para el operador del despliegue: comprueba conectividad con `SELECT 1` y legibilidad del store. Devuelve exclusivamente `healthy`/`degraded`, métricas acotadas y traza técnica. No hay endpoint HTTP de health ni exposición pública de base, credenciales o detalles. `--evaluate` registra transición local de alerta; el launcher debe admitir explícitamente este comando, no comandos arbitrarios. La evaluación periódica la realiza el supervisor local del despliegue, no cada usuario.

## Supervisión dedicada

El supervisor lifecycle inicia `startDeploymentObserver(absoluteDescriptorFile)`
al poseer HTTP y worker. Ejecuta inmediatamente y luego cada treinta segundos
tras finalizar el ciclo anterior: nunca hay dos evaluaciones simultáneas. El
comando es exclusivamente `deployment-console.php apollo:observe --evaluate`,
con entorno privado preparado por el descriptor y comprobación del release
limpio; no recibe comandos de API ni reutiliza variables APP/DB del host.

La consola es asíncrona, sin shell, con timeout de quince segundos y captura
máxima de 300000 bytes. Solo se acepta el reporte contractual y un exit coherente;
STDERR, contenido adicional o errores producen un estado finito `degraded`,
nunca su texto crudo. El callback privado recibe únicamente `event`, `status`,
`trace_id`, `entry_point` y `transition` validados (sin métricas ni datos de
negocio). Si el reporte no pudo obtenerse, el estado degradado no inventa una
traza. El receptor inicial es STDERR privado del supervisor, no un servicio
externo; su captura requiere retención del administrador del proceso.

El handle exportado tiene `stop()` y `stopped`: cancelar retira el timer,
termina su consola propia y espera el cierre de streams. Si ese cierre falla,
ambos rechazan `observation_stop_failed`; no continúa ciclos ni afirma que el
proceso murió. Si ya salió pero sus pipes no cerraron, se espera como máximo un
segundo adicional y se retiran únicamente los streams propios, sin señalizar un
PID salido ni procesos descendientes desconocidos; el cierre no acreditado sigue
siendo un fallo. El supervisor cancela la observación antes de retirar HTTP/worker
y mantiene visible un teardown fallido. Caídas reales de HTTP/worker son parte
de esa supervisión, no una conclusión obtenida de `SELECT 1`.

Si el retiro falla después de una caída o de un fallo de arranque del observador,
el supervisor devuelve `deployment_stop_failed`, igual que al recibir una señal.
Solo un retiro acreditado conserva `child_exited`, `observation_exited` u
`observation_start_failed`. Un cierre no acreditado exige reconciliar los recursos
propios antes de reiniciar; el error finito no significa que dejaron de existir.

## Runbook apollo-red

La alerta `page` indica que, entre al menos 20 muestras de los últimos 5 minutos, 5% o más fallaron o superaron 1 s. Son guardrails iniciales ajustables tras medir tráfico, **no** un SLO productivo demostrado. Una reducción de tráfico o el silencio no cierran un incidente: recuperación requiere una ventana con al menos 20 muestras por debajo de esos límites. Cada cambio produce exactamente `incident` o `recovered`, máximo 32 transiciones retenidas. El receptor inicial es el registro privado local, sin email/servicio externo.

1. Ejecutar `apollo:observe --evaluate` en el despliegue autorizado. Leer contadores por operación/cola y percentiles con `scripts/observability/report.mjs`; comparar contra la versión desplegada y las migraciones registradas.
2. Usar la traza mostrada por la API para localizar eventos `api.completed`, `exception.reported`, `queue.attempt` en los JSONL privados. La categoría finita permite distinguir base, transporte o runtime sin abrir datos de pasajeros. No copiar payloads de trabajo ni credenciales a tickets.
3. Ante health degradado revisar servicio de base, permisos/espacio de almacenamiento privado y logs seguros del proceso. Ante incremento tras despliegue consultar el runbook de rollback, preservando backups/cola; no borrar registros ni reejecutar acciones monetarias para depurar.
4. Escalar al administrador técnico autorizado. Registrar el incidente con traza técnica, versión y contadores; después del arreglo ejecutar evaluación de nuevo y confirmar transición `recovered`. Si la causa fue un paso incorrecto, corregir este runbook junto con el incidente.

## Pruebas

Los deadlines de cola también finalizan RED: Laravel emite `JobTimedOut` antes
de terminar el daemon, incluso si quedan intentos y no emite `JobFailed`.
Apollo registra una única muestra fallida y un cierre seguro `queue.attempt`
con la traza existente. Si `JobFailed` ya finalizó un timeout terminal, no se
duplica la muestra ni el cierre. No se registran nombres de trabajos, payloads,
mensajes ni límites recibidos como etiquetas.

`node scripts/verify-observability.mjs timeouts` prueba los listeners reales
con eventos del dispatcher y trabajos canónicos: timeout reintentable, evento
duplicado, timeout terminal y siguiente éxito. Es portable, pero no demuestra
una señal real. `node scripts/verify-observability.mjs timeout-worker` exige
PCNTL, PostgreSQL y un daemon real, sin `--once`: prueba un plazo de un segundo,
payload cifrado conservado, reintento exitoso y timeout terminal sin doble
conteo. Solo envejece la reserva de cola de su fixture sintético para no esperar
`retry_after`. Luego procesa un trabajo distinto sin heredar su contexto.
Windows sin PCNTL rechaza este modo; no omite silenciosamente la prueba.
El workflow Linux incluye ambos modos. La ejecución futura de CI no se presume
aprobada por la existencia del test ni por el éxito del modo portable.

`node --test tests/observability/*.test.mjs` verifica esquemas, cardinalidad, histogramas, exclusión de datos arbitrarios y envejecimiento. `node scripts/verify-observability.mjs` crea exclusivamente PostgreSQL y almacenamiento temporales propios: valida firma, tampering y otra clave; incidente/recuperación y retención; provoca error SQL real desde API; sigue un trabajo cifrado en worker y retry por la misma traza; comprueba RED, health privado y ausencia del dato sintético en salidas. El token de éxito se imprime solo tras todas esas verificaciones. Los modos `unit`, `quality`, `integration` existentes siguen admitidos. La aceptación de M1 exige además integración independiente con lifecycle dedicado y aislamiento OS; las pruebas sintéticas no certifican producción.

La prueba de incidente utiliza solicitudes HTTP reales que fallan en la base desechable. Luego repara esa dependencia sintética y realiza solicitudes exitosas a la misma ruta hasta demostrar la recuperación, sin inyectar métricas ni vaciar la ventana. `edge-cases.php` prueba además el catch que preserva la excepción original, su registro contractual, correlación, RED y rechazo de fechas corruptas sin modificar datos válidos.

`node scripts/verify-observability.mjs dedicated` exige un release Git limpio y
usa los launchers y el runtime privados reales, con el rol de base dedicado.
Solicita recuperación de contraseña por la API publicada; SMTP loopback falla
realmente, el worker consume el payload canónico cifrado y conserva la misma
traza en dos reintentos y el fallo terminal. Una fixture privada reencola solo
ese trabajo propio mediante `queue:retry` después de reparar SMTP; no ejecuta
trabajos ni instala rutas diagnósticas en la API. El worker real entrega el correo.

El simulacro provoca y repara un fallo SQL propio, observa `incident/recovered`
desde el supervisor con su periodo real de treinta segundos y tráfico HTTP nuevo,
sin evaluar alertas manualmente ni escribir métricas. Comprueba también health
degradado/restaurado al retirar/restaurar LOGIN al rol sintético, archivos/health
inaccesibles por HTTP y ausencia de credenciales, email y token conocidos en los
registros retenidos. Sus cuentas, roles, contenedor, puertos y archivos son
exclusivamente temporales. Estas pruebas no sustituyen el aislamiento entre
usuarios OS/ACL y despliegues de APOLLO-021 ni certifican producción o todo M1.

Ambos simulacros calculan el tráfico de recuperación por lotes, leyendo de nuevo
la ventana real de cinco minutos después de cada lote. Una respuesta exitosa
también puede superar un segundo: no se presume que todo tráfico nuevo es rápido.
Se exigen al menos veinte solicitudes nuevas exitosas y una ventana realmente
por debajo de ambos umbrales, con un presupuesto máximo de mil solicitudes.
Si persiste la lentitud, la prueba falla con contadores agregados seguros; no
cambia umbrales, borra métricas ni declara recuperación por expirar las muestras.
La transición final sigue siendo decisión del evaluador real; en el simulacro
dedicado solo la publica el observador periódico del supervisor.

El cleanup del simulacro intenta restauraciones y retiro por separado. Antes de
cerrar PostgreSQL o eliminar runtime exige cierre del observador y de los dos
hijos propios. Si no puede acreditarlo, conserva los recursos sintéticos para
reconciliación y falla con un error finito; no declara limpieza por ausencia de
un handle ni omite un fallo del supervisor. Los negativos de
`dedicated-cleanup.test.mjs` verifican esa secuencia sin afectar recursos reales.
