# ADR-0015: Entornos local-first y transición a producción

- Estado: Aceptado
- Fecha: 2026-10-03

## Contexto

Apollo comenzará con dos participantes y todavía no necesita asumir el costo ni el acoplamiento de una plataforma de producción. El propietario aprobó desarrollar la aplicación y su base de datos en local, conservar código e historial en GitHub y migrar posteriormente a una VPS o plataforma administrada. La base objetivo sigue siendo PostgreSQL; Supabase es una opción futura de PostgreSQL administrado, no un segundo backend aprobado.

Elegir ahora Hostinger, Railway, Vercel, Supabase u otro proveedor convertiría una decisión operativa todavía no medida en una dependencia arquitectónica. A la vez, omitir la ruta de transición permitiría que el entorno local acumule supuestos imposibles de desplegar.

## Decisión

- El desarrollo, las pruebas de integración y la base de datos comienzan en local con el entorno reproducible descrito en `docs/development/local-environment.md`.
- GitHub aloja el repositorio, los pull requests, el seguimiento y la CI; no aloja la base de datos de desarrollo.
- La aplicación conserva configuración por entorno, secretos fuera del repositorio, migraciones versionadas y almacenamiento reemplazable.
- El proveedor de producción se elige mediante un spike posterior que mida seguridad, persistencia, backup/restore, región, observabilidad, costo, soporte de workers/colas y capacidad de rollback.
- La base de producción será PostgreSQL administrado cuando se apruebe el despliegue. Supabase puede suministrarlo si supera el spike, pero Apollo no adopta por defecto PostgREST, Auth, Storage ni APIs propietarias como contrato de dominio.
- Antes de migrar se probarán backup/restore, migraciones expand/contract, compatibilidad de versión/extensiones, importación sanitizada y rollback.
- Preview, staging y producción se activan después de aprobar el destino; staging utiliza únicamente datos sintéticos o anonimizados.

## Alternativas consideradas

### Elegir inmediatamente un proveedor de producción

- Permitiría previews antes.
- Introduce costo y restricciones sin carga real ni requisitos operativos medidos.
- Rechazada durante la preconstrucción; se reevalúa mediante el spike de despliegue.

### Usar Supabase como backend completo desde el inicio

- Reduce configuración inicial de varios servicios.
- Duplicaría o acoplaría identidad y contratos que pertenecen al núcleo y a las APIs versionadas de Apollo.
- Rechazada; únicamente PostgreSQL administrado permanece como opción prevista.

### Mantener una base local sin ruta de migración

- Es la opción de menor esfuerzo inmediato.
- Traslada el riesgo al despliegue y debilita la reproducibilidad.
- Rechazada.

## Consecuencias

- La selección concreta del hosting no bloquea la construcción local.
- Ninguna funcionalidad puede depender de rutas, credenciales o servicios exclusivos de la máquina de desarrollo.
- APOLLO-024 deberá convertir esta decisión en CI completa, staging, despliegue y rollback verificables cuando exista un destino aprobado.
- Cambiar de PostgreSQL o adoptar servicios propietarios de plataforma exige un ADR posterior.

## Especificaciones relacionadas

- `docs/development/local-environment.md`
- `tasks/plan.md`
- ADR-0002 y ADR-0003
