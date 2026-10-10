# Formularios administrativos — APOLLO-020

Estado: incremento local verificado el 2026-10-10; no certifica el cierre de M1 ni habilita usuarios reales.

## Comportamiento

La pantalla de acceso combina el directorio autorizado con invitación, alta de perfil, revisión y revocación de concesiones. Usa exclusivamente el contrato v1 y sus adaptadores; no accede a tablas del backend.

- La cuenta existente se selecciona desde el directorio. Sus datos de contacto no se copian al contrato de concesión.
- Antes de enviar, se muestra una intención inmutable con UUID, alcance, vigencia y revisión esperada. La confirmación es explícita.
- Un resultado incierto permite únicamente reintentar esa misma intención. No se cambia su UUID ni se incrementa automáticamente la revisión ante un conflicto.
- Cambiar contexto o CSRF retira el editor y aborta la solicitud anterior. Las respuestas tardías no restauran sus datos.
- Revocar una concesión no desactiva al usuario ni sus otros perfiles. La autorización y los límites de delegación permanecen en el backend.
- Las fechas se muestran en hora dominicana y se envían con desplazamiento UTC explícito. Las aprobaciones gerenciales son personales, no un flujo electrónico nuevo.

## Verificación de este incremento

Las siguientes comprobaciones pasaron después de corregir los hallazgos de revisión independiente:

```powershell
# Desde apps/backoffice
npm test
npm run verify
npm audit --audit-level=high

# Desde la raíz; datos y servidores locales desechables
node scripts/verify-session-auth.mjs integration ui
```

La prueba real verifica invitación, alta y revocación en PostgreSQL/HTTP, incluida una respuesta alterada después de aplicar la invitación y un reintento con una sola entrada de auditoría. Comprueba teclado, ausencia de desbordamiento a 320/768/1024/1440 px, controles automatizados WCAG A/AA, consola/red y descarte de acceso revocado. Las capturas del formulario, incertidumbre y revocación fueron inspeccionadas visualmente.

La revisión encontró y corrigió dos nombres accesibles que no contenían el texto visible de sus botones. Se añadió una regresión explícita de etiqueta-en-nombre (WCAG 2.5.3), además de los controles automatizados. Esto no equivale a una certificación completa de accesibilidad con lectores de pantalla.

Persisten fuera de este incremento: inscripción y recuperación desde navegador, pérdida de todos los factores, soporte técnico temporal, matriz integral de segregación y aceptación conjunta de M1.
