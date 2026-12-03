# Transporte local del propietario: Windows

Este componente interno prepara el ejecutor de recuperación de ADR-0021.
No habilita recuperación HTTP, no crea cuentas ni amplía permisos. El flujo
completo del propietario quedó integrado mediante PR #132 (véase
[avance del propietario](owner-mfa-recovery.md)); la aceptación de M1 sigue pendiente.

## Límites

- Windows 10 o posterior, Windows PowerShell 5.1 del sistema y fuentes instaladas
  de Apollo. La evidencia actual corresponde a Windows de 64 bits.
- El código instalado, su directorio, el toolchain, el propietario con su SID y
  los administradores del host son confiables. No se promete aislamiento entre
  dos procesos que usan ese mismo SID.
- La policy y el registro canónico deben coincidir. El transporte no sustituye
  esa comprobación ni la verificación personal de identidad.
- No se añade un servicio, runner, endpoint ni comando ordinario de despliegue.

## Entrega privada

`owner-recovery-windows.ps1` acepta solicitudes acotadas por entrada estándar y
carga únicamente las dos fuentes C# instaladas. Fija los módulos de PowerShell
del sistema y compila en un directorio privado del SID, independiente de TEMP.
Elimina los recursos del compilador antes de despachar un proceso supervisado.
Una instalación de solo lectura rechaza la operación; no usa un directorio
compartido como alternativa.

La publicación vacía a disco un `<operation_id>.pending` con la ACL privada del
SID y lo renombra por handle a `<operation_id>.grant` sin sustitución. Un
`.taken` de una revisión anterior impide publicar para la misma intención y se
revisa durante la limpieza. Los handles de los antecesores permanecen abiertos
y se reutiliza el lector de policy. Se rechazan reparse points, archivos con
enlaces adicionales y ACL ajenas al SID.

El consumidor valida vigencia y autoridad antes de reclamar. La reclamación
vuelve a verificar la identidad y huella del archivo sobre un handle exclusivo
con acceso DELETE y solo entonces solicita `FileDispositionInfo`. Solo el
consumidor que completa esa eliminación obtiene el recibo. La limpieza también
retira temporales privados que llevan diez minutos sin escritura y pueden
abrirse en exclusiva.

## Ejecución y cancelación

`scripts/platform/owner-supervision.mjs` contiene el transporte de procesos;
la decisión de recuperar una cuenta permanece en Identity y en su ejecutor local.
En Windows crea un Job con terminación al cerrar su último handle. Asigna el hijo
durante `CreateProcess`, antes de ejecutar código, y limita la herencia a los tres
handles estándar. No existe una segunda operación de asignación tras la creación.
Esta opción exige [Windows 10 o posterior](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-updateprocthreadattribute).

La solicitud ocupa una línea JSON; el llamador mantiene abierta la entrada.
Su EOF indica que murió o canceló ese llamador, sin buscarlo por un PID reutilizable.
El helper retira el Job. La cancelación normal permite acabar la limpieza del
compilador y tiene una escalada acotada contra el helper aún observado vivo.
Si se termina forzosamente durante compilación, pueden quedar archivos privados
de código; no se certifica todavía la limpieza automática de ese residuo.

Entrada y salida del hijo están limitadas a 16 KiB y su ejecución a 60 segundos.
Escritura de stdin y lectura de stdout/stderr son concurrentes: un hijo que no lee
no puede bloquear el temporizador. Cualquier stderr o exit distinto de cero impide
devolver éxito. Los diagnósticos se descartan. Node comprueba tamaño, código,
UTF-8 y base64 canónico; el ejecutor de recuperación debe validar adicionalmente
el esquema de sus metadatos antes de imprimirlos. El token no pertenece a esa salida.

## Pruebas del componente

Con el Node fijado por el repositorio, en Windows:

```text
node --test tests/platform/owner-recovery-native-layout.test.mjs tests/platform/owner-recovery-delete-boundary.test.mjs
node --test tests/platform/owner-recovery-windows-bridge.test.mjs
node --test tests/platform/owner-recovery-windows-supervision.test.mjs
```

Los controles usan archivos privados y procesos sintéticos con retiro propio.
Un observador adquiere handles de ambos procesos antes de cancelar; verifica esos
handles después, sin terminar procesos a partir de números guardados. Se prueban
éxito, timeout, cancelación y muerte del llamador, además de stdin bloqueado,
stderr, salida excesiva, codificación, ACL, enlaces y negativa de digest.

Estos resultados no prueban la composición con PostgreSQL, la reinscripción MFA
real, el rescate completo ni la retirada de procesos en Linux. Esas obligaciones
permanecen en el incremento de recuperación del propietario de issue #9.
