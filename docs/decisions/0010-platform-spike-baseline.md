# ADR-0010: Línea base resultante del spike de plataforma

- Estado: Aceptado
- Fecha: 2026-10-02

## Contexto

El plan original condicionó la selección final a un spike de AureusERP, Atomic CRM y Voyant. El spike inspeccionó revisiones inmutables, licencias, dependencias, pruebas, extensión, seguridad y compatibilidad con PostgreSQL antes de iniciar módulos de negocio.

## Decisión

1. **AureusERP** será la base condicionada de Apollo y se fija inicialmente al commit `070cacc4ec39939ac3ddbf3f62cbad8bbd0000a9`. Apollo lo extenderá mediante plugins, adaptadores y contratos propios; no modificará su núcleo salvo una excepción aprobada mediante otro ADR.
2. **Atomic CRM** será únicamente una fuente de patrones y componentes MIT seleccionados. Apollo no adoptará la aplicación completa, su backend Supabase/PostgREST ni su lock de dependencias.
3. **Voyant** queda excluido del código, paquetes y dependencias del MVP. Su repositorio no estaba disponible y no fue posible verificar una revisión inmutable ni un archivo de licencia. Solo puede citarse como antecedente conceptual; reabrir su uso exige un snapshot obtenido legalmente y un nuevo análisis.
4. Los upgrades de AureusERP entrarán mediante PR de compatibilidad con revisión de diff, migraciones, licencias, auditoría de dependencias y pruebas. No se seguirá una rama móvil en producción.
5. Antes de implementar dominios se cerrará la línea base de seguridad: dependencias parcheadas, autenticación endurecida, rate limiting, credenciales acotadas y revocables, MFA para roles privilegiados, idempotencia y auditoría transaccional fail-closed.

## Consecuencias

- Apollo conserva un solo backend y un solo libro contable.
- El dominio turístico será código propio de Apollo y no dependerá de la disponibilidad de Voyant.
- La revisión de Atomic se hace por archivo/componente con procedencia y dependencias nuevas, no mediante un fork integral.
- El commit fijado de AureusERP se conserva como referencia reproducible; cualquier actualización debe demostrar compatibilidad.
- Las vulnerabilidades observadas en locks upstream deben remediarse antes de crear la línea base ejecutable de Apollo.

## Evidencia resumida

- AureusERP y Atomic CRM tenían licencia raíz MIT verificable y actividad reciente.
- El commit fijado de AureusERP tenía CI upstream satisfactoria y soporte PostgreSQL en su matriz, pero requiere extensiones de seguridad y auditoría propias de Apollo.
- Atomic superó las pruebas focalizadas de frontend y funciones, pero conserva acoplamientos a Supabase/PostgREST y no se adopta como backend.
- El remoto y la API del repositorio de Voyant devolvieron indisponibilidad; una afirmación comercial de licencia no sustituye el archivo de licencia y el código auditables.

## Relación con decisiones anteriores

Este ADR ratifica ADR-0001 para AureusERP/Atomic, reemplaza su expectativa de reutilizar Voyant y aplica la allowlist ampliada de ADR-0004.
