# Diagnósticos seguros del framework — APOLLO-025

Incremento integrado mediante [PR #87](https://github.com/IngBisono/apollo-erp/pull/87)
el 2026-10-08, merge `bbfe868aa209fba7c5ddd398a8ab0c1da38275bd`, tras revisión
independiente y los cuatro checks del head `3239b351f01efd26954dd7ac68e40aeb20adb8ad`.
No completa observabilidad ni M1. Solo entorno local y pruebas con datos sintéticos.
No activa producción, proveedores externos ni usuarios reales.

## Problema y decisión

Una respuesta HTTP segura no impide que Laravel registre antes el mensaje de
una excepción, SQL, argumentos o una respuesta SMTP. El cifrado de los jobs
tampoco protege la columna `failed_jobs.exception` ni la salida del worker.

Apollo compone adaptadores externos al núcleo para esos tres productores:

- `SafeExceptionHandler`: conserva las exclusiones, respuestas y política de
  reintentos de Laravel; sustituye reporte y representación en consola.
  No ejecuta métodos/callbacks de reporte de la excepción: podrían divulgar
  datos antes del saneamiento. Una misma instancia no se reporta dos veces.
- `SafeFailedJobProvider`: conserva UUID, payload cifrado y los mecanismos
  existentes de consulta, reintento y poda; solo sustituye el diagnóstico.
  El modo certificado requiere `database-uuids`, no descartar jobs fallidos.
- `SafeWorkCommand`: conserva ejecución, eventos y reintentos; emite progreso
  seguro también sin `--json`, evitando nombres de jobs/colas y mensajes.

`SafeDiagnostics` admite únicamente eventos, resultados y categorías finitos.
El esquema versión 1 contiene instante UTC, evento, nivel y, cuando corresponde,
categoría/resultado. No admite metadatos libres, usuarios, rutas, clase de
excepción, mensaje, SQL, archivo, traza, argumentos ni excepciones anteriores.
`DiagnosticWriter` escribe a stderr, sin pasar por el logger del framework.
Si el sink falla intenta un aviso constante y acotado; si también falla stderr,
se pierde el diagnóstico sin recursión ni exposición. La detección de esa
degradación aún forma parte de la observabilidad completa pendiente.

Esto no sustituye la auditoría de identidad ni modifica sus journals. Tampoco
sanea automáticamente cualquier llamada explícita a un logger realizada por
otro componente; esas superficies deben revisarse al incorporarlas.

## Verificación

```powershell
php tests/observability/diagnostics.php
node scripts/verify-observability.mjs unit
node scripts/verify-observability.mjs quality
node scripts/verify-observability.mjs integration
node scripts/verify-session-auth.mjs integration contracts
```

La prueba de esquema compara excepciones adversarias y fallos reales de streams.
La composición comprueba las extensiones realmente resueltas por Laravel, un
control positivo con el Handler original, exclusiones y duplicados, y conserva
consulta/poda de trabajos fallidos.

La integración usa PostgreSQL 16 desechable y un servidor HTTP loopback propio:
una ruta exclusiva del fixture genera un error SQL y encola un trabajo cifrado
que falla realmente y otro que termina correctamente. Un worker separado prueba
salidas JSON/CLI, persistencia y reintento. Las rutas del fixture nunca se
registran en el bootstrap de la aplicación. Recursos y marcador se limpian
solo cuando pertenecen a esa ejecución.

Quedan pendientes para APOLLO-025: correlación API/cola, métricas RED, salud,
retención/supervisión del sink, runbooks y un evaluador/receptor que demuestre
una alerta accionable y su resolución. Pruebas de productores seguras no
certifican ninguno de esos requisitos por sí solas.
