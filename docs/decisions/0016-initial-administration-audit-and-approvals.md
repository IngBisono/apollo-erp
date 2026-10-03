# ADR-0016: Administración, auditoría y aprobaciones iniciales

- Estado: Aceptado
- Fecha: 2026-10-03

## Contexto

Apollo necesita perfiles comprensibles para Reservaciones, Operaciones, Ventas, Finanzas, agencias externas y administración. En la etapa inicial de Alcega, el propietario decidió que Consulta/Auditoría no sea un rol independiente y que las aprobaciones gerenciales correspondan al Administrador general. Mantener en el plan un perfil separado de Dirección/Auditoría o negar esas aprobaciones al administrador contradice esa decisión y complicaría innecesariamente una operación pequeña.

Concentrar funciones no debe convertirse en acceso directo a tablas, borrado de evidencia o bypass de reglas de negocio. La autorización sigue evaluándose por caso de uso, alcance, estado y política, y debe permitir una separación posterior cuando otros operadores o el crecimiento de Alcega la requieran.

## Decisión

- Los perfiles internos iniciales son Administrador general, Reservaciones, Operaciones, Ventas y Finanzas; las agencias externas usan perfiles limitados a su organización.
- Consulta y Auditoría son capacidades integradas en el Administrador general, no un perfil separado en el MVP.
- El Administrador general tiene visibilidad transversal y actúa como aprobador gerencial inicial de excepciones que requieran ese nivel.
- Tener acceso a todas las áreas no permite escribir tablas directamente, borrar historial, omitir motivos, alterar eventos previos ni saltar invariantes de estado, dinero o aislamiento.
- Toda aprobación conserva solicitante, aprobador, motivo, valores relevantes, decisión y momento. Si el administrador ejecuta además otra acción del flujo, la concentración queda visible en la auditoría.
- Los perfiles y paquetes se versionan. En operadores con mayor separación organizativa podrán crearse perfiles gerenciales o de auditoría dedicados sin cambiar los contratos de dominio.
- Soporte técnico utiliza acceso temporal, justificado y revocable; no hereda el perfil de Administrador general para la operación cotidiana.

## Alternativas consideradas

### Mantener Dirección/Auditoría como rol obligatorio

- Mejora la separación formal desde el primer día.
- No corresponde a la organización inicial aprobada y añade una identidad artificial.
- Rechazada para el MVP; permanece como evolución configurable.

### Convertir al Administrador general en un bypass irrestricto

- Facilita resolver errores manualmente.
- Rompe auditoría, invariantes y seguridad, y vuelve irreproducible el estado del sistema.
- Rechazada.

### Conceder permisos individuales permanentes por usuario

- Parece flexible.
- Produce acumulación de privilegios y configuraciones difíciles de auditar.
- Rechazada; se mantienen perfiles, paquetes versionados, alcances y políticas contextuales.

## Consecuencias

- APOLLO-020 debe probar autorización tanto por API como por UI y registrar pruebas negativas por rol.
- Las pantallas de auditoría del Administrador general son de consulta; cualquier corrección ocurre mediante un caso de uso explícito y genera una nueva evidencia.
- La concentración inicial de funciones es una decisión visible y reversible, no una excepción silenciosa.

## Especificaciones relacionadas

- `tasks/plan.md`
- `docs/product/decision-questions.md`
- ADR-0002
