# Lector nativo Windows de policy del propietario

Parte de APOLLO-020/M1. Es un auxiliar interno de lectura, no un mecanismo de
recuperación de cuentas. No se publica por HTTP, entrega tokens ni modifica
usuarios, permisos o datos del negocio. El futuro consumidor debe ligar el
principal y los bytes al [registro control-plane](owner-policy-registry.md).

## Frontera de confianza

`modules/Apollo/Platform/native/owner-policy-windows.ps1` se ejecuta desde código
instalado confiable con Windows PowerShell 5.1, sin perfil, argumentos adicionales
ni cambios de ExecutionPolicy. Antes de cargar C#, comprueba el SID efectivo de
Windows, no `USERNAME`, `USER` o una identidad proporcionada por el entorno.
La búsqueda de módulos se limita al directorio `Modules` del propio Windows
PowerShell, sin rutas de PowerShell 7 o del usuario; no se cambia configuración
del equipo. Las fixtures pueden informar fases finitas de arranque en CI sin
mostrar identidades, paths, entradas o errores originales.

La compilación utiliza un scratch aleatorio creado con DACL privada/protegida
bajo el directorio de código confiable. Configura explícitamente TempFiles y
TMP/TEMP solo de ese proceso; no usa el temporal heredado para compilar. Una
instalación read-only falla sin fallback. La respuesta se retiene hasta limpiar
el scratch con validación de padre/nombre/marcador y borrado no recursivo. Ante
entradas inesperadas se conserva privado y no se publica respuesta.

El lector conserva handles no-follow de cada componente sin compartir borrado.
Comprueba tipo, ruta canónica, propietario/DACL y archivo de un solo enlace;
la policy tampoco comparte escritura. Root, `owner-policy.json` y `delivery`
deben tener propietario y DACL protegida exclusivos del SID esperado. Los
ancestros no pueden permitir reemplazo por principales ajenos. Se rechazan
junctions/reparse points, UNC, ADS, dispositivos y rutas ambiguas.

El protocolo versionado usa STDIN/STDOUT y base64 canónico, con entrada limitada
a 32768 bytes y policy UTF-8 de hasta 16384 bytes. Fallos: código 64, sin salida
parcial ni diagnósticos. No se autentica una policy solo porque el auxiliar pueda
leerla: el consumidor también debe verificar digest, instalación y operador.

## Verificación

```text
node --test tests/platform/owner-policy-windows.test.mjs
node --test tests/platform/*.test.mjs
```

Las pruebas usan únicamente carpetas sintéticas propias con marcador y ACL
privadas; no cambian permisos del perfil, AppData, cuentas o instalaciones. Cubren
SID incorrecto, ACL abiertas, enlaces, rutas/protocolo inválidos, UTF-8/tamaño,
compilación privada pese a un temporal heredado modificable y fallo de limpieza
sin respuesta ni borrado amplio. Los junctions/hardlinks de cleanup no afectan
sus destinos. El probe C# es solo código de pruebas, no autoridad de producción.
El workflow Baseline ejecuta estos controles en Windows real.

Código/toolchain instalados, administradores, SYSTEM y TrustedInstaller forman
parte del host confiable. Procesos con el mismo SID comparten autoridad; no se
promete separarlos por nombre ni resistir al administrador del equipo. La
validación del registro, autoridad PHP, supervisión del futuro CLI y entrega
privada se integran y verifican aparte. Este auxiliar no completa M1.
