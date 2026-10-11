# ADR-0021: Recuperación MFA con verificación personal

- Estado: Aceptado
- Fecha: 2026-10-10 (America/Santo_Domingo)
- Autorización: aprobación expresa del propietario en esta conversación.
- Implementación: pendiente; esta decisión no certifica APOLLO-020 ni M1.

## Contexto

Una cuenta puede perder el autenticador y todos sus códigos de recuperación.
Recuperar únicamente la contraseña no resuelve esa pérdida. El correo tampoco
es prueba suficiente de identidad para retirar MFA. Las aprobaciones de Alcega
son personales, fuera del ERP; Apollo conserva la constancia, no sustituye esa
verificación ni crea un circuito automático de aprobación.

## Decisión

- El Administrador general verifica personalmente la identidad fuera del ERP
  antes de autorizar la recuperación. Registra motivo y referencia de la
  constancia, además del usuario afectado; actor y momento los fija el servidor.
  No se almacenan fotografías de documentos, contraseñas, secretos ni códigos.
- La autorización es una operación explícita, idempotente y auditable, limitada
  al operador y alcance vigentes. Exige una sesión del administrador con MFA;
  soporte técnico y otros perfiles no pueden autorizarla.
- Apollo revoca sesiones, desafíos y factores anteriores, y deja la cuenta en
  recuperación pendiente. Ningún perfil puede entrar solo con contraseña durante
  ese estado. Se exige nueva inscripción MFA antes de recuperar acceso.
- Se reutilizan usuario, credenciales, broker y enrolamiento canónicos. No se
  duplican identidades ni se entregan secretos al administrador. Si también se
  perdió la contraseña, su recuperación es un paso distinto y no libera el
  bloqueo MFA pendiente.
- No cambia perfiles, paquetes, alcances ni permisos. Al completar la inscripción
  se generan códigos nuevos de un uso; los anteriores no vuelven a ser válidos.
- La recuperación de un administrador la autoriza otro administrador vigente;
  no hay autorización propia desde una sesión del usuario afectado.
- Si perdió acceso el único administrador, se utiliza un procedimiento local
  exclusivo del propietario, auditable y ligado a la instalación dedicada. El
  control del host y la verificación personal son su límite de confianza; no se
  expone por HTTP ni se habilita recuperación automática por correo. No reutiliza
  el bootstrap de primer usuario como bypass ni habilita permisos nuevos.
- Cambios críticos y constancia se confirman atómicamente. Un fallo no deja la
  cuenta sin factores y sin bloqueo ni registra un éxito inexistente.

## Alternativas consideradas

- **Restablecer MFA mediante correo:** descartado; convierte un solo canal en
  sustituto del segundo factor y contradice la verificación personal aprobada.
- **Borrar el secreto MFA y permitir login normal:** descartado; podría conceder
  acceso con contraseña a perfiles que normalmente no exigen MFA.
- **Soporte con privilegios permanentes de administrador:** descartado; aumenta
  exposición y contradice el acceso temporal de ADR-0016.
- **Recrear la cuenta o alterar la base manualmente:** descartado; pierde
  continuidad, permisos y evidencia, y evita los contratos de dominio.

## Consecuencias y verificación requerida

Se requiere estado persistente de recuperación, revocación efectiva e historial
sin secretos. API/UI deben probar autorización, MFA del aprobador, identidad y
operador ajenos, constancia ausente, idempotencia, concurrencia, rollback de
auditoría y denegación de acceso hasta la nueva inscripción. El procedimiento
local debe probarse con cuentas sintéticas, controles negativos y registro del
propietario; nunca contra cuentas reales durante el desarrollo.

Este mecanismo depende de la diligencia de la verificación humana y del control
seguro del host. Una constancia registrada no demuestra por sí sola que una
persona verificó correctamente la identidad. La pantalla y el runbook deben
explicar esa responsabilidad y distinguir autorización de recuperación completa.

## Especificaciones relacionadas

- [Administración inicial](0016-initial-administration-audit-and-approvals.md)
- [Recuperación de contraseña](../development/password-recovery.md)
- [Plan maestro](../../tasks/plan.md)
