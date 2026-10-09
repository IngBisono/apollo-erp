# Cliente de consultas administrativas

Adaptador de solo lectura para directorio de membresías, historial por membresía
y eventos de seguridad. Consume las tres operaciones publicadas y sus tipos
generados; no modifica el backend, usuarios, permisos ni journals.

Reutiliza la frontera segura de lectura de Identity: cookie del mismo origen,
GET sin cuerpo, caché deshabilitada, redirección rechazada, límite de quince
segundos y cancelación. No reintenta ni guarda datos. Los errores exponen solo
códigos finitos y mensajes locales, nunca el cuerpo o la excepción del servidor.

Exige un contexto administrativo válido y su capacidad específica; el servidor
sigue verificando sesión, MFA, vigencia y alcance. La página es un entero 1–1000,
se envía como decimal canónico, y la respuesta debe corresponder a esa página,
con máximo 25 filas, sin total global ni campos adicionales. IDs repetidos,
snapshot de otro operador/sucursal, paquete incompatible, secretos, fechas
inválidas o historial de otra membresía se rechazan, no se filtran silenciosamente.
Directorio exige UUID ascendente; los eventos de seguridad comprueban instante
descendente e ID descendente en empates, como las consultas PostgreSQL publicadas.

Directorio conserva cuentas desactivadas y concesiones revocadas, porque sirven
para administración. Historial comprueba ambos snapshots dentro del alcance,
usuario inmutable y secuencia de revisiones. Toda la página conserva un único
usuario y revisiones estrictamente descendentes; para revisiones consecutivas,
el snapshot anterior de la más nueva debe coincidir íntegramente con el posterior
de la precedente (fechas comparadas como instantes). Admite saltos por el filtro de
sucursal, pero no duplicaciones ni inversiones. Los eventos de credenciales carecen
de sucursal histórica: solo se admite auditoría del operador completo; no se
atribuye una sucursal usando las membresías actuales.

Verificación: pruebas positivas/negativas del cliente, generación API sin cambios,
formato, tipos y build. No constituye una interfaz administrativa ni certifica
por sí solo HTTP/E2E de esa interfaz. Permanecen pendientes edición, invitación,
enrolamiento/recuperación y demás aceptación completa de APOLLO-020/M1. Revisión
independiente y CI son necesarias antes de integrar este adaptador.
