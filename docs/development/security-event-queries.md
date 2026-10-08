# Consulta de eventos de seguridad — APOLLO-020

Estado: backend integrado mediante PR #82, con revisión independiente y los cuatro checks de CI aprobados. No completa APOLLO-020 ni M1. No habilita usuarios reales ni un entrypoint de producción.

## Alcance y autorización

Reutiliza `apollo_identity_security_events`, el journal donde enrolamiento MFA y recuperación de contraseña registran sus eventos comprometidos. No crea otro historial, no escribe eventos de lectura y no permite borrar ni modificar evidencia.

Requiere sesión Apollo, MFA, membresía vigente y `audit.view` con alcance de todo el operador. Consulta/Auditoría sigue integrada en Administrador general, sin otro rol. El operador procede exclusivamente de configuración. No mezcla capacidades de varios contextos ni permite elegir otro operador por cabecera o query.

Los eventos de credenciales afectan a la cuenta canónica, no a una sucursal de trabajo. El journal no contiene un alcance histórico por sucursal: atribuirle el alcance de la membresía actual expondría información anterior de otra sucursal. Por eso un administrador limitado a sucursal recibe `403 access_denied`, incluso cuando el usuario tenga actualmente una membresía en esa sucursal. El historial específico de membresías conserva sus reglas anteriores para ambos alcances históricos.

Los eventos antiguos continúan visibles para el administrador del operador si la identidad se desactiva, se elimina lógicamente o pierde membresías. No se hace un join con permisos actuales que borre esa evidencia de la vista.

## Contrato provisional

`GET /api/apollo/v1/identity/security-events?page=1`, cookie y `X-Apollo-Membership`. `page` es el único parámetro admitido: entero decimal canónico 1–1000, por defecto 1. Arrays, vacío, ceros iniciales, fracciones, exponentes y filtros de operador/sucursal/usuario se rechazan con 422.

Respuesta: `{ data: [...], page: 1, has_more: false }`. Cada evento contiene únicamente `id`, `user_id`, `event` y `occurred_at` normalizado a UTC con offset explícito. No serializa usuarios, nombres/correos, contraseñas, tokens, secretos/códigos MFA ni excepciones. Respuestas `no-store`; eventos por instante descendente e ID descendente para desempatar, 25 por página y sin total global. Una página vacía no es un error. Lecturas sucesivas no congelan el journal; ante nuevos eventos se debe refrescar desde la primera página.

Sesión ausente/inválida: 401; contexto/autoridad/alcance/origen inválidos: 403; query no admitida: 422. Solo hay GET/HEAD; no existe endpoint de mutación de este journal. PR #83 integra el contrato OpenAPI inicial y los errores transversales seguros; véase [contrato API de plataforma](platform-api-contract.md).

## Verificación y límites

La migración incremental `2026_10_07_000002_index_operator_security_history.php` añade el índice `(operator_id, occurred_at, id)` que corresponde al orden del endpoint, sin sustituir el índice histórico por usuario. La suite PostgreSQL comprueba su definición y el rollback/reaplicación conservando íntegro el journal.

`security-events-unit.php` prueba denegación antes de almacenamiento; `security-events-integration.php` prueba PostgreSQL real, configuración cacheada/no cacheada, páginas estables, instantánea inalterada, operador ajeno, campos permitidos, UTC e historia de una identidad desactivada. `security-events-http.mjs` prueba cookies/MFA/contexto/origen reales, queries inválidas, páginas y rechazo de métodos de escritura junto al recorrido completo de invitación/sesiones/recuperación.

Comandos: `node scripts/verify-identity.mjs unit`, `integration`, `quality` y `node scripts/verify-session-auth.mjs integration`. El diagnóstico `integration administration` es útil para aislar fallos, no reemplaza la suite completa. Solo cuentas sintéticas y recursos desechables.

Siguen pendientes interfaz/E2E/accesibilidad, soporte temporal, recuperación de todos los factores y las otras cinco áreas del M1. Esta consulta no completa observabilidad: APOLLO-025 aún requiere correlación API/cola, métricas, salud y alertas.
