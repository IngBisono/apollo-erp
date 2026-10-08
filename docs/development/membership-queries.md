# Directorio e historial de membresías — APOLLO-020

Estado: backend integrado mediante PR #79, con pruebas PostgreSQL/HTTP y los cuatro workflows de CI aprobados. No completa APOLLO-020 ni M1. No activa usuarios reales, interfaz ni producción.

## Consulta administrativa

El directorio usa `identity.members.manage`; el historial usa `audit.view`, integrado en el Administrador general, sin un rol adicional. Autenticación, MFA obligatorio y membresía vigente se verifican antes de consultar. Las rutas reutilizan la frontera de sesiones; respuestas y errores tienen `no-store`. El operador procede de configuración y la sucursal de la membresía seleccionada. No se admiten filtros que permitan elegir otro alcance ni se unen los permisos de varios contextos.

Se reutiliza el usuario canónico Aureus, sin duplicarlo. Cada fila representa una membresía, no necesariamente una persona distinta. Incluye su estado, vigencia, perfil/paquete, revisión y únicamente nombre, correo y estado de la cuenta. El Administrador puede ver concesiones revocadas y cuentas desactivadas para gestionarlas; las cuentas eliminadas lógicamente quedan fuera del directorio. Una definición de perfil desconocida no se convierte en permiso ni se proyecta como una membresía válida. No se exponen contraseñas, tokens, secretos/códigos MFA, roles globales ni relaciones internas.

El historial es de solo lectura: actor, operación, motivo, instante y snapshots anterior/nuevo con campos permitidos. No devuelve fingerprints internos ni ofrece borrado, rollback o edición de eventos. Para un Administrador limitado a sucursal, la membresía actual y **ambos** alcances históricos deben ser visibles; moverla a su sucursal no revela cambios realizados anteriormente en otro alcance. Una creación con snapshot anterior nulo puede ser visible si su alcance nuevo coincide. ID desconocido, de otro operador o fuera de sucursal produce el mismo `403 access_denied`, sin consultar conteos globales.

## Contrato provisional

Bajo `/api/apollo/v1/identity`, con cookie de sesión y `X-Apollo-Membership`:

| Método/ruta | Resultado |
| --- | --- |
| `GET /memberships?page=1` | Directorio autorizado |
| `GET /memberships/{id}/history?page=1` | Cambios de esa membresía dentro del alcance autorizado |

Ambas respuestas: `{ data: [...], page: 1, has_more: false }`. Tamaño fijo de 25; páginas 1–1000, sin total global. `page` debe ser un entero decimal canónico; arrays, cero, negativos, exponentes, fracciones, ceros iniciales y parámetros desconocidos producen 422. La ausencia de `page` equivale a 1. Una página sin resultados es vacía, no un error.

Directorio ordenado por UUID; historial por revisión descendente, con instante/UUID como desempates. Lecturas sucesivas no constituyen una instantánea congelada: si cambia el directorio durante la navegación, se debe refrescar desde la primera página. La UI futura debe usar `expected_revision` al editar la fila leída, nunca una revisión deducida de la posición de la página.

## Verificación y límites

`queries-unit.php` prueba autorización antes del repositorio, alcance del actor y límites de página. `queries-integration.php` usa PostgreSQL real y configuración cacheada/no cacheada: páginas estables, proyección canónica, exclusión de otra sucursal/operador, cuentas desactivadas/eliminadas, historial de una concesión revocada, scopes anterior/nuevo y denegaciones por cada perfil. `queries-http.mjs` recorre cookies/MFA reales, parámetros inválidos, origen, cabeceras, páginas, campos permitidos y ausencia de secretos junto con las suites existentes de sesión y administración.

Comandos:

```powershell
node scripts/verify-identity.mjs unit
node scripts/verify-identity.mjs integration
node scripts/verify-session-auth.mjs integration
node scripts/verify-identity.mjs quality
```

No sustituyen la interfaz/E2E/accesibilidad pendiente ni completan APOLLO-022. La [consulta general de eventos de seguridad](security-event-queries.md) está integrada mediante PR #82; soporte temporal y recuperación de todos los factores siguen pendientes. El motor de alta/bootstrap está integrado mediante PR #80 e [invitación HTTP](user-onboarding.md) mediante PR #81. PR #83 integra el contrato inicial y normaliza los instantes del historial a UTC sin modificar el journal. Los tests usan exclusivamente cuentas sintéticas y bases desechables.
