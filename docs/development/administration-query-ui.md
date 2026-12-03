# Consultas administrativas — interfaz local

Directorio de membresías, historial anterior/nuevo y eventos de seguridad de solo
lectura en `/access`, después de verificar sesión, contexto y acceso al área de
Administración. Consume el cliente generado; no accede a tablas ni cambia permisos.

Cada consulta/página retira los datos anteriores, cancela su petición previa y
descarta respuestas tardías. Cambiar perfil, actualizar permisos o cerrar sesión
desmonta las consultas. Un rechazo, fallo o respuesta incoherente retira el contexto
completo y solicita actualización explícita: no conserva acceso ni reintenta.

Se muestran cuenta activa, concesión habilitada y fechas de vigencia por separado;
ninguno sustituye la autorización del servidor. Fechas visibles en
`America/Santo_Domingo`, conservando el instante original en `time`. El historial
es texto escapado, conserva motivo/actor/revisión y ambos snapshots; no tiene
rollback ni edición. Eventos de credenciales requieren alcance de todo el operador
porque no conservan sucursal histórica.

Directorio compacto con detalles expandibles mediante teclado. El área autenticada
aprovecha el ancho disponible: historial anterior/nuevo lado a lado en escritorio
y apilado en móvil, sin cambiar la distribución del formulario de acceso. Actualizar una
consulta vuelve a la primera página para no tratar el journal como una instantánea
congelada. Paginación manual de 25 registros como máximo, sin inventar totales; puede haber
páginas cortas con continuación por el filtrado del backend. Estado vacío, carga,
error, foco al resultado, controles nativos y tokens neutrales. No se almacena
contenido en navegador ni se cargan recursos externos.

Verificación requerida: pruebas de estado/interfaz, build y la suite real
`node scripts/verify-session-auth.mjs integration ui`, con cuentas/PostgreSQL
desechables, controles positivos/negativos, teclado, axe AA, consola/red y capturas.
Revisión independiente y CI pendientes antes de integrar. No es un entrypoint de
producción ni completa APOLLO-020/M1: invitación, administración de escritura,
enrolamiento, recuperación completa y soporte temporal estaban pendientes en ese incremento
(integrados después mediante PR #98, #101, #103, #126, #132 y #133).
