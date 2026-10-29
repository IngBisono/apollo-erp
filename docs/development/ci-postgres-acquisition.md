# Imagen PostgreSQL en CI

El job Core usa la misma imagen oficial `postgres:16`. Antes de iniciar los entornos desechables, comprueba si está disponible localmente; si falta, intenta descargarla.

Solo se reintentan errores transitorios de red/adquisición: hasta tres descargas de 60 segundos, con esperas de 2 y 4 segundos. El límite total de adquisición es 196 segundos, incluyendo la inspección local de 10 segundos. Errores de autenticación, certificados, permisos o imagen inexistente fallan sin reintento.

No se reintentan contenedores, migraciones ni pruebas. No cambian autenticación de Docker, registros, TLS ni checks obligatorios. Si el registro sigue sin responder, el job falla y bloquea la integración; este mecanismo no garantiza disponibilidad de Docker Hub.

Pruebas locales: `node --test tests/core/ci-postgres.test.mjs`. Simulan los resultados del ejecutable. Desde ADR-0023, GitHub Actions está desactivado y el helper queda conservado como herramienta histórica; adquisición e integración reales se verifican localmente siguiendo [la guía vigente](local-validation.md), sin simular variables de un runner GitHub.
