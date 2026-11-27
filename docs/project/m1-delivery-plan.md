# M1: plan de cierre por entregables

Revisión: 2026-10-23. Aprobación: petición del propietario de ajustar el plan,
issues y milestones tras analizar la demora de M1. Cambia la ejecución y el
seguimiento; se conservan los requisitos de M1 y ADR-0021. No se adelantan M2,
portales, PWA ni producción. No se asigna una fecha sin una estimación aprobada.

Actualización 2026-10-29: ADR-0023 sustituye el CI hospedado por filtros locales antes del push, con evidencia de la revisión exacta. El resto del alcance, frentes, dependencias y aceptación integral se conserva.

## Tres frentes coordinados

| Frente | Issues | Preparación y construcción | Dependencia real para aceptar |
|---|---|---|---|
| A. Identidad y permisos | [#9](https://github.com/IngBisono/apollo-erp/issues/9) | Integrar lo validado; completar rescate, mantenimiento, soporte temporal y matriz de permisos | Flujo completo API/UI, revocación, recuperación y segregación verificados |
| B. Diseño y aislamiento | [#12](https://github.com/IngBisono/apollo-erp/issues/12), [#10](https://github.com/IngBisono/apollo-erp/issues/10) | Diseño puede avanzar sobre componentes/tokens; aislamiento y backup/restore sobre runtime/binding existentes | Diseño prueba las pantallas integradas; aislamiento incluye las rutas finales de A |
| C. Contratos y aceptación de plataforma | [#11](https://github.com/IngBisono/apollo-erp/issues/11), [#13](https://github.com/IngBisono/apollo-erp/issues/13), [#14](https://github.com/IngBisono/apollo-erp/issues/14) | Revisar ya contratos, despliegue y observabilidad existentes; corregir únicamente huecos de aceptación | Revalidar la combinación final afectada por A/B, sin reconstruir componentes ya integrados |

Diseño no depende del cierre completo de Identidad. Preparar aislamiento tampoco
requiere terminar cada pantalla de MFA. Estas dependencias se aplican a la
aceptación integrada, no a toda preparación o construcción del frente.

## Checkpoints dentro del mismo milestone

1. **CP1 — Consolidación:** revisar/integrar PR existentes cuando su revisión y
   controles del commit final estén aprobados. Resolver primero los hallazgos
   conocidos de recuperación y mantenimiento; registrar cada bloqueo con causa,
   siguiente acción y prueba que permitirá cerrarlo.
2. **CP2 — Seis entregables aceptados:** cada issue #9–#14 se cierra cuando sus
   propios criterios completos pasan sobre código integrado. Puede cerrarse antes
   que las demás. Actualizar los contratos finales y fijar un candidato conjunto.
3. **CP3 — Aceptación de M1:** ejecutar regresión e integración completas sobre
   ese candidato, confirmar requisitos y documentación, y cerrar M1. Si cambia
   código relevante, invalidar solo la evidencia afectada y revalidar la combinación.

Los checkpoints son secciones de seguimiento; no se crean milestones adicionales
ni issues por clase, capa, script o ejecución de pruebas. M2 conserva su identidad
y solo empieza cuando M1 tiene aceptación completa.

## Salida verificable de cada issue

| Issue | Resultado obligatorio para cerrar |
|---|---|
| #9 APOLLO-020 | Usuarios y administración auditada; sesiones/MFA/recuperación completa, incluido propietario; soporte temporal; cinco perfiles con negativos API/UI y segregación financiera |
| #10 APOLLO-021 | Aislamiento real de API, sesiones/tokens, colas, bases y archivos; backup/restore; privilegios mínimos y revisión adversarial |
| #11 APOLLO-022 | Todas las rutas finales en OpenAPI v1; cliente TypeScript, errores, filtros/paginación, concurrencia/idempotencia, compatibilidad y documentación comprobados |
| #12 APOLLO-023 | Tema intercambiable, componentes neutrales, iconos coherentes, Storybook, AA/teclado/responsive y procedencia de componentes reutilizados |
| #13 APOLLO-024 | Checks, build, migración y despliegue local reproducibles; fallo crítico bloquea merge; rollback ejercitado y documentado |
| #14 APOLLO-025 | Correlación real API/cola, RED/health privado, retención, incidente, alerta y recuperación sin datos personales ni secretos |

La segregación financiera de #9 prueba capacidades y contratos de autorización
con casos sintéticos; no exige construir facturación o el libro contable de M6.
Los controles de rescate y aislamiento Windows/Linux ya previstos se conservan.

## Orden inmediato y límites de trabajo

- #126: verificar el estado final y resolver/integrar la pantalla MFA existente;
  no volver a desarrollar sus formularios y adaptadores.
- #123: resolver la observación abierta del lector Unix, comprobar regresiones e
  integrar la autoridad local. Completar el ejecutor y entrega privada existentes.
- Mantenimiento: conservar el trabajo de `codex/APOLLO-020-mfa-maintenance`;
  resolver el posible bloqueo previo al timeout SQL y acotar la espera de sus
  pruebas para que los recursos desechables siempre se retiren. Después revisar,
  validar y publicar el flujo coherente.
- En paralelo lógico, preparar #12 y #10; preparar la aceptación de #11/#13/#14.
  Máximo un incremento coherente activo por frente. Un bloqueo de una rama no
  detiene tareas independientes que tengan archivos y recursos propios.
- Antes de crear otro incremento de seguridad, distinguir un requisito incumplido
  o defecto concreto de una mejora opcional. No ampliar M1 con mejoras opcionales;
  registrarlas para evaluación posterior. Ningún requisito vigente se difiere
  mediante esta regla.

## Archivos compartidos y coordinación

- Identidad: dominio/infraestructura Identity, pantallas `features/identity`,
  adaptadores y pruebas propios de autenticación/administración.
- Diseño: `components`, tokens/estilos, historias y pruebas de diseño. No reservar
  todo `apps/backoffice` para una sola actividad.
- Aislamiento: fixtures y pruebas en `tests/isolation`, runner y documentación
  propios; datos desechables independientes.
- Coordinador: cliente generado, manifiestos/locks, configuración de build y validación local,
  entrypoints, composición y cambios compartidos del shell. Integrar cambios
  compartidos de forma secuencial antes de ejecutar las pruebas afectadas.

Antes del siguiente despacho, reconciliar las reservas de archivos heredadas con
esta partición y confirmar que su trabajador anterior terminó. No tomar una
reserva ajena ni declarar verificado el trabajo pendiente al reasignarlo.
Si los agentes no están disponibles, continuar secuencialmente en un frente
desbloqueado; dejar la revisión independiente pendiente sin fingir su resultado.

## Validación y merge

1. Durante el incremento, ejecutar las pruebas del comportamiento afectado y
   controles proporcionales al riesgo. Corregir fallos antes de ampliar el alcance.
2. Al completar el incremento coherente, ejecutar su integración y revisión;
   agrupar dominio, adaptación y pruebas del mismo flujo en una PR revisable.
3. Pasar todos los filtros locales aplicables antes del push, registrar revisión,
   entorno, comandos y resultados, y resolver las conversaciones antes de integrar.
   GitHub Actions y sus checks obligatorios se retiran por ADR-0023; se conservan
   PR, resolución de conversaciones y prohibición de borrado/force-push.
4. No repetir una suite completa local ya aprobada con los mismos inputs solo
   por consultar progreso. Repetir cuando cambien código/dependencias/contexto,
   surja un fallo o sea la aceptación independiente/final requerida. Cada PR sigue
   aportando evidencia local vigente; este plan no habilita omitir pruebas ni
   declarar exitosos controles que no se ejecutaron.
5. En CP3 ejecutar la combinación completa, incluida recuperación, aislamiento,
   diseño, contratos, despliegue/rollback y observabilidad. Un check parcial nunca
   sustituye ese cierre.

## Seguimiento

GitHub Issues conserva el estado diario y evidencia. `tasks/todo.md` mantiene
criterios y dependencias; el manifiesto conserva los 11 milestones y los mismos
IDs. Cada cuerpo de issue distingue base integrada, siguiente entrega y condición
de cierre. Las PR parciales usan `Refs`, no cierran la issue antes de tiempo.
Las hojas de verificación ya aprobadas se conservan como evidencia acotada; no se
vuelven a implementar ni equivalen por sí solas al cierre del milestone.
