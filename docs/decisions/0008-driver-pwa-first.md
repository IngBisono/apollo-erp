# ADR-0008: PWA primero para el portal de choferes

- Estado: Aceptado
- Fecha: 2026-09-24
- Aclaración de alcance: 2026-10-02

## Contexto

Los choferes necesitan consultar asignaciones, navegar, avanzar estados, registrar espera, incidencias y gastos desde sus teléfonos. Construir aplicaciones nativas independientes para Android e iOS aumentaría costo de desarrollo, publicación y mantenimiento antes de validar las necesidades reales de la operación.

Una PWA puede reutilizar el backend, contratos, seguridad y componentes web de Apollo, pero no debe prometer el mismo comportamiento que una aplicación nativa para GPS continuo con la pantalla bloqueada.

## Decisión

- Después de validar el back-office interno, el primer cliente móvil de choferes será una PWA responsive e instalable desde el navegador.
- Consumirá las APIs versionadas de Apollo y no accederá directamente a tablas ni modelos internos.
- Incluirá asignaciones, aceptación/rechazo según política, navegación externa, estados secuenciales, espera, incidencias, gastos y cierre.
- Tendrá cola local limitada y sincronización idempotente para conectividad inestable.
- Aplicará mínimo privilegio: sin precios, márgenes, crédito, notas ajenas ni servicios de otros choferes.
- La captura de ubicación requerirá autorización, propósito y retención definidos.
- La primera versión de la PWA no garantiza rastreo continuo en segundo plano con el teléfono bloqueado.
- Si ese rastreo se vuelve obligatorio, se evaluará una solución híbrida o nativa que reutilice backend y contratos, documentada en un ADR posterior.

## Alternativas consideradas

### Aplicaciones nativas Android e iOS desde el inicio

- Mejor acceso a tareas persistentes, GPS y capacidades del dispositivo.
- Duplica especialidades, pipelines, distribución y pruebas antes de demostrar la necesidad.
- Rechazada para la primera entrega móvil.

### Portal web no instalable

- Menor trabajo inicial.
- Pierde acceso rápido, experiencia a pantalla completa, manifest y capacidades offline controladas.
- Rechazada frente a una PWA progresiva.

### Rastrear al chofer mediante aplicaciones personales de terceros

- Reduce desarrollo aparente.
- Introduce dependencia, privacidad, gobernanza y fragmentación de datos.
- Rechazada como fundamento de Apollo; cualquier integración futura deberá ser explícita y opcional.

## Consecuencias

- Habrá una sola base funcional web para la primera experiencia móvil.
- La PWA no forma parte del MVP interno definido en ADR-0011; esta decisión solo fija la tecnología cuando se construya el portal de choferes.
- Deben probarse navegadores y teléfonos reales usados por Alcega, además de instalación, reconexión y sincronización.
- La arquitectura debe mantener un adaptador de capacidades del dispositivo y evitar que la lógica de dominio dependa del navegador.
- Las limitaciones de segundo plano se comunicarán claramente y se medirán antes de invertir en una app.

## Especificación relacionada

- `docs/product/operations-business-rules.md`
