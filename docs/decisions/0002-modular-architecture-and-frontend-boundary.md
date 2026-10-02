# ADR-0002: Monolito modular y frontend reemplazable

- Estado: Aceptado
- Fecha: 2026-09-24

## Contexto

La interfaz de Apollo cambiará a medida que el producto madure. El frontend debe poder rediseñarse o reemplazarse sin romper contabilidad, reservas u operaciones.

## Decisión

Adoptar un monolito modular con arquitectura hexagonal/clean, API REST versionada y contrato OpenAPI. El frontend operativo será React/TypeScript y consumirá clientes generados. Filament podrá continuar en administración/finanzas mientras sea adecuado.

Los módulos se comunican mediante casos de uso, contratos y eventos; no mediante acceso directo a tablas ajenas. Se usará outbox transaccional para efectos asíncronos importantes.

## Consecuencias

- El frontend es reemplazable y testeable por contrato.
- Se evita el costo prematuro de microservicios.
- La disciplina de límites y pruebas de arquitectura es obligatoria.
- Algunas operaciones requieren DTOs adicionales en lugar de reutilizar modelos ORM.

## Alternativas descartadas

- MVC acoplado de extremo a extremo: dificulta sustituir la UI.
- Microservicios iniciales: aumentan operación y consistencia antes de conocer bien el dominio.
- Atomic/Supabase como segundo backend: duplicaría identidad y datos maestros.
