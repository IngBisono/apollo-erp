# Seguridad de Apollo

## Estado del proyecto

Apollo no tiene todavia una version desplegable ni un programa publico de recompensas. Travel Easy continua siendo la fuente operativa oficial hasta que exista una migracion aprobada, reconciliada y reversible.

## Reporte responsable

No abras un issue publico con una vulnerabilidad, una credencial o datos personales. El propietario del repositorio debe recibir el reporte por un canal privado acordado y registrar internamente:

- componente y revision afectada;
- impacto y pasos minimos de reproduccion;
- evidencia sanitizada;
- mitigacion temporal, correccion y verificacion;
- necesidad de rotar credenciales o notificar a terceros.

## Alcance minimo de los controles

- autenticacion, autorizacion y aislamiento entre operadores;
- separacion de datos internos de proveedores y datos visibles a clientes/agencias;
- idempotencia y auditoria de movimientos monetarios y estados criticos;
- gestion de secretos fuera del repositorio;
- dependencias, procedencia, SBOM y licencias;
- proteccion de datos personales y minimizacion de telemetria.
