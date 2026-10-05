# ADR-0017: Adoptar AureusERP mediante una composición externa verificable

- Estado: Aceptado para desarrollo local; no habilita producción
- Fecha: 2026-10-03

## Contexto

El propietario autorizó iniciar Apollo después de cerrar las decisiones P0. APOLLO-011 debe probar que el núcleo fijado puede instalarse, extenderse y mantener contabilidad en PostgreSQL sin empezar con un fork modificado. ADR-0010 fija el commit y el parche mínimo original; ADR-0018 aprueba posteriormente una composición acotada que excluye el flujo móvil fuera del MVP.

## Decisión

1. Materializar AureusERP en `apps/core` mediante un instalador versionado y comprobar la composición aprobada antes y después de las pruebas. El diff autorizado está limitado y documentado por ADR-0018.
2. Versionar los módulos propios en `apps/apollo` y `modules/Apollo`. Registrar `PlatformServiceProvider` desde el bootstrap de Apollo; la única edición de providers upstream es la exclusión explícita de Barcode aprobada en ADR-0018.
3. Reutilizar contactos, empresas, permisos y contabilidad detrás de adaptadores Apollo. Los servicios turísticos no acceden a tablas internas del núcleo ni crean otro libro contable. La matriz detalla los puntos concretos de integración y lo que falta validar.
4. Mantener despliegue y base dedicados por operador (ADR-0003/0015). El contexto multiempresa de Aureus no equivale a aislamiento entre operadores: ciertos registros con empresa nula son compartidos por diseño.
5. Ejecutar integración en PostgreSQL 16 desechable, con secretos efímeros y sin coordenadas de una base externa. CI replica instalación, integridad, calidad y pruebas en Linux.
6. No publicar todavía endpoints ni el panel upstream. MFA en Filament no cubre automáticamente el login por API. Identidad, auditoría transaccional, idempotencia y contratos siguen siendo gates de APOLLO-020/022/024 y no se dan por resueltos por reutilizar Aureus.

## Alternativas consideradas

- Copiar todo el núcleo al repositorio Apollo: facilita una instalación sin descarga upstream, pero hace más difícil distinguir modificaciones propias y actualizaciones; descartado en esta fase.
- Editar providers/controladores del núcleo: rápido inicialmente, pero crea un fork difícil de actualizar; descartado.
- Incorporar Aureus como paquete Composer genérico: upstream es una aplicación completa con plugins integrados, no un SDK autónomo; no aporta un límite más claro en este punto.

## Consecuencias

La instalación inicial depende de la disponibilidad del upstream y de sus artefactos Composer. Antes de distribuir un producto se evaluará un mirror/paquete verificable con avisos y SBOM completo, sin cambiar silenciosamente el commit.

El código propio conserva un punto de entrada claro y pruebas aisladas. No hay aún servidor Apollo, API turística, flujo de reservas ni frontend. Los siguientes cortes son APOLLO-012 (recurso React por contrato) y APOLLO-014 (vertical con caso de uso, persistencia y outbox), con los hallazgos de [la matriz](../audits/aureus-adoption.md) como condiciones de adopción.
