# Alta canónica y acceso inicial — APOLLO-020

Estado: motor backend implementado y en verificación; endpoint HTTP de invitación aún no registrado en este incremento. No completa APOLLO-020 ni M1. No activa usuarios reales ni producción.

## Una sola identidad

`UserOnboarding` crea el usuario canónico Aureus y conserva sus observers, incluido el Partner asociado. El Administrador elige un perfil Apollo v1, sucursal y vigencia opcionales, motivo obligatorio y, únicamente para Reservaciones, el paquete `reservation-payments:v1`. La autoridad se verifica después de adquirir los locks; una suplencia no puede conceder vigencia superior a la del administrador. No se importan cuentas existentes, de otro operador ni eliminadas por su correo.

El caso de uso no asigna roles globales upstream ni admite una contraseña del administrador. Genera un hash de una contraseña aleatoria desconocida. El destinatario establece su contraseña mediante el broker `users` y su enlace con caducidad; cambiarla no elimina MFA ni cambia las membresías. Finanzas, Administración y el paquete de cobros siguen requiriendo enrolamiento MFA antes de acceder.

Cuenta, Partner, membresía, auditoría, token y trabajo de correo cifrado se guardan en una sola conexión/transacción PostgreSQL. Si falla auditoría o entrega en cola, todo se revierte. Un worker no observa el trabajo hasta el commit. `operation_id` admite únicamente el reintento idéntico del mismo actor/tipo y conserva el resultado original, sin otro usuario ni correo. Sus fingerprints se anexan al journal de membresías existente; no se crea un segundo historial ni se permite confundir un alta con una revisión normal.

La entrega reutiliza [recuperación de contraseña](password-recovery.md): origen confiable configurado, `QUEUE_CONNECTION=database`, SMTP con TLS verificado salvo un sink local/testing, token hasheado y notificación cifrada. Ningún enlace, contraseña o secreto se devuelve en un DTO ni se registra en logs de aplicación. `/recuperar-acceso` es una pantalla aún pendiente: el laboratorio HTTP no es un portal operativo.

## Primer Administrador general

El comando local `apollo:identity:bootstrap` requiere entorno `local`/`testing`, operador configurado, `APOLLO_IDENTITY_BOOTSTRAP=true` e interacción con confirmación personal. Está desactivado por defecto. No tiene endpoint HTTP, no acepta nombre/correo/contraseña como argumentos y no funciona con `--no-interaction`.

Tras configurar el SMTP/worker autorizado del entorno local, una persona ejecutaría:

```powershell
php apps/apollo/artisan apollo:identity:bootstrap --operator=identificador-configurado --operation=uuid-del-comando
```

El comando solicita nombre, correo y constancia de autorización, y pide confirmación antes de crear acceso. Usar el mismo UUID y datos permite reconocer un intento ya completado, no recrearlo. Un advisory lock global de la base serializa la inicialización incluso entre procesos configurados con operadores distintos. Cualquier membresía anterior, aunque revocada o caducada, impide otro bootstrap. No sirve para sustituir recuperación de una cuenta bloqueada. Al terminar se debe desactivar el opt-in y reconstruir la caché Apollo si corresponde. No se ejecuta contra cuentas reales durante estas pruebas.

## Verificación y alcance pendiente

`onboarding-unit.php` prueba autorización, vigencia y reintentos; `bootstrap-integration.php` prueba el comando real con confirmación/refusal y usuario/Partner canónicos; `bootstrap-lock.php` observa en PostgreSQL un proceso contendiente realmente bloqueado; `onboarding-integration.php` prueba cifrado, duplicados, otro operador, cuentas eliminadas y rollback después de un fallo real de auditoría. La suite repite con caché real y sin caché, y prueba rollback/reaplicación de la migración sin borrar usuarios.

```powershell
node scripts/verify-identity.mjs unit
node scripts/verify-identity.mjs integration
node scripts/verify-identity.mjs quality
node scripts/verify-core.mjs integrity
```

La invitación HTTP con CSRF/MFA/origen, la entrega SMTP real en loopback y el reset del destinatario requieren el siguiente incremento; las pruebas HTTP en elaboración no se consideran integradas aquí. También siguen pendientes UI/E2E/accesibilidad, soporte temporal, recuperación de todos los factores, consulta de eventos de seguridad y las otras cinco áreas de M1. El directorio e historial sí están integrados mediante PR #79.
