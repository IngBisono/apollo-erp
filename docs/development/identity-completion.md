# Identidad: trabajo restante de M1

M1 continúa en desarrollo. Las consultas administrativas y el acceso por contexto ya están integrados; este documento no certifica el cierre de APOLLO-020.

## Cliente de cambios administrativos

`apps/backoffice/src/api/administration-write-api.ts` consume los contratos v1 ya publicados para invitar, crear una concesión y revisar/revocar una concesión. No añade endpoints ni toca tablas de otros módulos.

- La cabecera identifica la concesión seleccionada y cada escritura exige CSRF y cookies de mismo origen. La autorización definitiva, el alcance, la prohibición de autoelevación y la delegación siguen siendo responsabilidad del backend.
- El caller conserva el mismo `operation_id` para la misma intención. El cliente no genera identificadores, no repite llamadas automáticamente y no cambia silenciosamente `expected_revision` después de un conflicto.
- Cada resultado debe corresponder al operador, concesión, perfil, sucursal, vigencia, revisión y condiciones solicitadas. La invitación acepta únicamente el usuario y fecha inicial generados por el servidor, no una proyección arbitraria de credenciales/contactos.
- Entrada y contexto se copian antes de esperar la respuesta. Una modificación posterior del objeto del caller no cambia el resultado que puede validarse.
- Un timeout, interrupción después del envío, 5xx o respuesta ajena al contrato deja el resultado incierto. No se debe iniciar una nueva operación para repetirlo: primero se consulta y/o se repite explícitamente la misma intención con el mismo UUID. Un rechazo 4xx conforme al contrato no se presenta como éxito.
- Errores no muestran cuerpos del servidor, secretos, mensajes de transporte ni razones de aborto. Los datos administrativos y CSRF permanecen en memoria; no se usa almacenamiento persistente del navegador.

Pruebas: `npm test` y `npm run verify` desde `apps/backoffice`. Las nuevas pruebas del adaptador ejercitan solicitudes reales `Request` del cliente generado y controles negativos; no sustituyen la prueba HTTP/PostgreSQL ni la validación de una pantalla.

## Todavía pendiente

Integrar formularios de invitación/alta/revisión/revocación y confirmación de intención; inscripción y recuperación desde el navegador; recuperación tras perder factores; soporte técnico temporal; pruebas negativas completas de API/UI y segregación financiera. La aceptación conjunta y sus evidencias permanecen en el ledger original de M1.
