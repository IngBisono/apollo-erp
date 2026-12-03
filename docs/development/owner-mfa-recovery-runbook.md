# Rescate local del único administrador

Procedimiento de [ADR-0021](../decisions/0021-personally-verified-mfa-recovery.md).
El código está integrado mediante PR #132; este documento no autoriza operar sobre
cuentas reales antes de la aceptación conjunta de #9 ni sustituye la aceptación de M1.

## Autoridad y preparación

El propietario verifica personalmente la identidad fuera de Apollo y conserva
una referencia de esa constancia. Marcar una casilla o ejecutar el comando no
demuestra que esa verificación ocurrió.

Se requiere una instalación dedicada válida, el usuario canónico activo y
exclusivo de ese operador, y un único Administrador general global vigente.
Otro administrador activo, aunque perdió MFA o no lo configuró, impide este
rescate excepcional. Las membresías históricas en otro operador también lo impiden.
Se mantienen todos los permisos existentes.

Un responsable autorizado debe haber provisionado el
[registro inmutable](owner-policy-registry.md) mediante el control-plane. Sus
datos, bytes/digest de policy, instalación y principal OS deben coincidir. La
[policy privada](local-owner-policy.md) y su directorio delivery están fuera del
checkout. El servicio no se registra ni repara esas condiciones automáticamente.

Código instalado, toolchain, propietario y administradores del host son confiables.
Procesos con el mismo UID/SID comparten esa autoridad. En producción la separación
entre propietario y servicio requiere identidades OS distintas y verificación
de permisos; no se obtiene cambiando el nombre de un proceso. Windows requiere
Windows 10 o posterior; Linux requiere la jerarquía y modos documentados y código
que no escape deliberadamente del grupo supervisado mediante setsid.

## Autorizar y entregar

Desde un checkout limpio del release fijado por el descriptor, con Node/PHP/core
preparados, el comando separado es:

```text
node scripts/platform/owner-recovery.mjs DEPLOYMENT_ABSOLUTO POLICY_ABSOLUTA authorize
```

Recibe por stdin un objeto JSON UTF-8. Se prepara antes de invocar el comando y
se conserva, si hace falta reconciliar, en un lugar privado fuera del repositorio.

```json
{
  "operation_id": "77777777-7777-4777-8777-777777777777",
  "user_id": 123,
  "expected_revision": 0,
  "personally_verified": true,
  "reason": "Identidad comprobada personalmente fuera de Apollo",
  "evidence_reference": "REFERENCIA-DE-LA-CONSTANCIA"
}
```

El UUID, usuario, revisión y referencia son ejemplos: deben corresponder a la
persona y operación reales. Cada intención nueva tiene UUID nuevo. El usuario
objetivo y su revisión se verifican mediante el procedimiento autorizado de la
instalación; el comando no elige otro beneficiario ni lo convierte en administrador.

Una confirmación `delivered` devuelve solo usuario, operación, revisión y
caducidad. La entrega privada está en `delivery/<operation_id>.grant`, accesible
al propietario. Contiene una autorización personal de diez minutos; no es una
sesión ni permite acceder con contraseña sola. Se entrega personalmente a la
persona verificada por el canal privado autorizado. No debe copiarse en chat,
correo automático, argumentos, URL, logs o repositorio.

La persona usa la pantalla existente **Recuperar acceso MFA**, con sus credenciales
y la autorización personal. Configura su autenticador y confirma un TOTP válido.
Solo entonces obtiene sesión y códigos nuevos. El secreto MFA y los códigos nuevos
pertenecen a esa persona; no son parte del recibo del propietario.

## Resultado incierto y renovación

El código 1 corresponde a un fallo local de preflight o entrada. El código 3
indica que PHP confirmó el rechazo sin confirmar la autorización del intento,
por ejemplo, por falta de registro del propietario. Corrige la causa del rechazo.
El código 2 indica un resultado incierto de `authorize`. Tras un timeout, cierre
o error de entrega puede existir un commit que ya revocó factores y sesiones y
dejó MFA pendiente; en Linux también se informa si no se pudo retirar el nombre
temporal `.pending` después de publicar el `.grant`.

Antes de volver a autorizar, se reenvía la **misma intención íntegra**, incluido
UUID, revisión, motivo y referencia. `reconciled` confirma metadatos del commit
previo sin otra revocación ni copia del token. No confirma que la persona recibió
la entrega ni que terminó de inscribirse. Cambiar la intención con el mismo UUID
produce conflicto.

Si se perdió la entrega o venció el grant, el replay no lo reconstruye. Tras
verificación personal explícita, se crea otra intención con UUID nuevo y la
revisión confirmada por la reconciliación. La nueva autorización usa otra revisión;
no habilita acceso con contraseña ni restaura factores antiguos.

Cancelar un proceso no es un rollback del estado confirmado. Desplegar un código
anterior tampoco debe borrar constancias, bajar revisiones o recuperar factores
anteriores. Las migraciones impiden eliminar ese historial si ya existen rescates.

## Limpieza

```text
node scripts/platform/owner-recovery.mjs DEPLOYMENT_ABSOLUTO POLICY_ABSOLUTA cleanup
```

Recibe `{}` por stdin. `removed` cuenta los recibos caducados y temporales
huérfanos retirados. Los `.pending` activos o recientes se saltan. Pasados diez
minutos desde la última escritura, se retiran si se puede verificar el archivo
privado y adquirir su acceso exclusivo. Linux también retira el alias temporal
de un `.grant` ya publicado al abrir el recibo.

Un recibo desconocido, inválido, con un ID distinto al de su nombre o con
permisos inseguros se conserva para revisión autorizada. El código 4 informa
un fallo de limpieza; también se informa si no se pudo borrar un `.pending`
vencido y elegible. Revisa los artefactos y vuelve a ejecutar `cleanup` cuando
se resuelva la causa. La limpieza deja intacto el historial canónico y el bloqueo
MFA.

Los auxiliares compilan fuentes fijas en staging privado. Una terminación forzada
durante compilación puede conservar residuos privados de código: se inspeccionan
por su ruta y marcador antes de cualquier limpieza. No contienen el token como
entrada del compilador; no se certifica una limpieza automática de ese caso.
