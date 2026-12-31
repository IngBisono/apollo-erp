# Imagen PostgreSQL en CI

Los jobs `core` y `core-http` usan la misma imagen oficial `postgres:16`. Antes de iniciar los entornos desechables, cada uno comprueba si está disponible localmente y la descarga si falta.

Solo se reintentan errores transitorios de red/adquisición: hasta tres descargas de 60 segundos, con esperas de 2 y 4 segundos. El límite total de adquisición es 196 segundos, incluyendo la inspección local de 10 segundos. Errores de autenticación, certificados, permisos o imagen inexistente fallan sin reintento.

No se reintentan contenedores, migraciones ni pruebas. No cambian autenticación de Docker, registros, TLS ni checks obligatorios. Si el registro sigue sin responder, el job falla y bloquea la integración; este mecanismo no garantiza disponibilidad de Docker Hub.

Pruebas unitarias: `node --test tests/core/ci-postgres.test.mjs`. Simulan los resultados del ejecutable. El helper se ejecuta en GitHub Actions según [la guía vigente](local-validation.md), donde se verifican la adquisición y la integración reales.
