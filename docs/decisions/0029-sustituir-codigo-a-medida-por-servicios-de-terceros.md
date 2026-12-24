# ADR-0029: Sustituir código a medida por servicios y componentes existentes

- Estado: Aceptado por el mantenedor en entrevista el 2026-12-16; implementación y verificaciones pendientes, listadas al final
- Fecha: 2026-12-16
- Decisor: mantenedor (Javier)
- Referencia: enmienda parcial a ADR-0009, ADR-0015, ADR-0021 y ADR-0027; complementa ADR-0003 y [ADR-0030](0030-mvp-en-dos-tramos-y-gobernanza-ligera.md)

## Contexto

Al 2026-12-13 casi todo el código de Apollo es identidad, plataforma y respaldo: unas 4.800 líneas en `modules/Apollo/Identity`, unas 5.000 en `modules/Apollo/Platform` y unas 9.400 de frontend, casi todas de pantallas de identidad. No existe aún ninguna pantalla de reservaciones, operaciones ni CRM, y M1 sigue abierto. La lectura se hizo sobre la documentación y la estructura del repositorio, sin ejecutar el código.

Varias piezas escritas a mano, o planificadas a mano, ya existen como servicio o componente mantenido por terceros. El criterio del mantenedor es reescribir o eliminar código propio cuando un tercero aporte más seguridad y soporte real. Hoy Apollo lo usará una sola empresa, Alcega Travel, con menos de diez empleados, por lo que las capas gratuitas bastan. A futuro cada operador contratará su propio VPS junto con Apollo.

## Decisiones

### 1. Identidad: Keycloak autoalojado, una instancia por operador

- Se adopta Keycloak (Apache-2.0) en el VPS de cada operador, de modo que los datos de login no salgan de su servidor. Esto es coherente con ADR-0003.
- El modelo de autorización de Apollo (membresía, paquete de capacidades, alcance y políticas contextuales) no se reemplaza.
- Se detiene la construcción de lo pendiente en APOLLO-020: ejecutor del rescate del propietario, entrega de autorizaciones, limpieza periódica e identidades externas de agencias. Lo ya integrado no se borra hasta que el spike S1 del [traspaso](../project/claude-code-handoff.md) decida qué sobrevive.
- Cómo se enlaza Keycloak con el usuario canónico de AureusERP también lo decide el spike S1.
- Costo asumido: el mantenedor da el soporte y aplica los parches de seguridad. Se mitiga con actualizaciones planificadas y un runbook.

### 2. Respaldos: restic o pgBackRest hacia Cloudflare R2

- Se descarta el formato de paquete propio con cifrado a mano de APOLLO-021.
- Los respaldos salen cifrados a R2. La clave de cifrado se guarda fuera del VPS.

### 3. Observabilidad: Sentry y monitor externo de disponibilidad

- Sentry para errores, con filtrado de datos personales, más un monitor externo de disponibilidad. Los logs detallados quedan en el VPS de cada operador.
- Se descarta construir el almacén de métricas RED propio y su retención (APOLLO-025).

### 4. Facturación electrónica e-CF: proveedor certificado detrás del adaptador planeado

- Proveedor principal: Mseller (confirmado por el mantenedor). Respaldos: DGMax y Alanube.
- Se descarta certificar un emisor propio. El adaptador e-CF/DGII de APOLLO-073 se mantiene como frontera y como puerto, de modo que cambiar de proveedor no toque el dominio.
- Los planes y precios citados (Mseller 250 comprobantes mensuales gratis, DGMax desde $35 al mes con 800 comprobantes, EF2 desde RD$2.499 al mes) son datos de cada proveedor. Se aceptan como base de trabajo y se confirman al contratar.

### 5. CRM (M5): spike de Krayin con regla de decisión

- Se posponen: cotización turística versionada, factibilidad y aprobaciones comerciales, traspaso a Reservaciones y analítica comercial avanzada (APOLLO-064, 065, 066 y 067). Los detalles del recorte están en ADR-0030.
- El M5 se reduce a captura de leads, cuentas, contactos y actividades.
- Resuelto el 2026-12-24: Krayin descartado y CRM fuera del MVP (ver la precisión al final). Lo que sigue es la regla original.
- Regla de decisión: se instala Krayin (MIT, Laravel) y se mide si se conecta a Keycloak y si respeta el modelo de membresías sin parches grandes. Si lo hace, se adopta. Si no, se construye el CRM esencial propio con patrones de Atomic CRM.
- Twenty, EspoCRM y SuiteCRM quedan descartados por licencia AGPL frente a la distribución propietaria de ADR-0013. Twenty tiene además archivos con licencia comercial y paquetes MIT.

### 6. Pagos: pasarela pospuesta

- En el MVP solo se registran pagos recibidos por transferencia, efectivo o terminal (M6). No hay pasarela.
- La pasarela se pospone hasta el portal de agencias y la venta B2C, y requiere una decisión propia con tres opciones: AZUL u otro adquirente local, Stripe mediante una empresa estadounidense, o un procesador intermedio.
- Alcega Travel ya tiene afiliación con AZUL (confirmado por el mantenedor). Eso reduce la fricción de esa opción, pero no la decide.
- Stripe no soporta oficialmente empresas registradas en República Dominicana, según las fuentes consultadas. La vía anunciada es constituir una empresa en EE. UU., lo cual requiere dictamen de un contador o abogado. El mantenedor necesita aceptar pagos internacionales.

### 7. Correo y mensajería

- Correo transaccional con Resend, con opción de pasar a Amazon SES si el volumen crece. Se mantiene la política SMTP con TLS obligatorio.
- Los avisos por WhatsApp se posponen. Desde el 2026-10-01 Meta cobra los mensajes de servicio y las plantillas de utilidad dentro de la ventana de atención, con 1.000 mensajes de servicio gratis al mes por número.

### 8. Tiempos de traslado

- Se calculan tiempos y distancias con Google Maps (Routes), sin mostrar mapa, detrás de un puerto propio para poder cambiar de proveedor.
- El mantenedor decidió no hacer una prueba previa de calidad en rutas reales de República Dominicana. Queda como riesgo aceptado.

### 9. Frontend: librerías, solo en pantallas nuevas

- En pantallas nuevas se adoptan TanStack Router, TanStack Query, React Hook Form y componentes Radix o shadcn.
- Las pantallas de identidad existentes no se migran. Muchas probablemente desaparecen con Keycloak.
- Cada dependencia entra con revisión de licencia, procedencia e inventario SBOM, según la política vigente.

## Consecuencias

- Menos código propio de seguridad (login, MFA, recuperación, cifrado de respaldos, métricas) y proveedores a quienes reclamar cuando algo falle, salvo Keycloak, cuyo soporte recae en el mantenedor.
- Dependencia nueva de terceros: Cloudflare R2, Sentry, Resend, Google Maps y un proveedor e-CF. Ninguno recibe datos personales innecesarios, y todos van detrás de un puerto o adaptador para poder cambiarlos.
- Hay que actualizar en GitHub las issues APOLLO-020, 021, 025, 059, 064 a 067, 073 y 075, y revisar la parte afectada de ADR-0021 y ADR-0027.

## Verificaciones y spikes pendientes

1. **Spike R2 y Sentry (pedido por el mantenedor).** Confirmar los límites vigentes de las capas gratuitas de ambos. Las fuentes difieren sobre los errores del plan gratuito de Sentry, entre 5.000 y 50.000 al mes. Verificar también el filtrado de datos personales de Sentry y la retención.
2. **Spike S1, Keycloak con Laravel y AureusERP.** Es el que decide qué código de Identity se elimina.
3. **Listado oficial de la DGII.** Verificar que Mseller y los respaldos figuren como certificados y que su soporte responda a cambios de norma. No bloquea el desarrollo, pero sí cualquier integración real con la DGII.
4. **Spike de Krayin (cerrado el 2026-12-24, descartado).** Instalación, conexión a Keycloak y mapeo a membresías. Se buscó una alternativa con licencia permisiva y no se encontró evidencia de una mejor.
5. **Spike de AZUL y decisión de pasarela,** antes de iniciar el portal de agencias o la venta B2C.
6. **Licencias del frontend.** Confirmar la licencia de cada librería en el inventario legal.

### Precisión del propietario (2026-12-17) — Spike S1

- Con base en [la nota del spike S1](../audits/keycloak-spike-2026-12.md), se **aplaza Keycloak**: `modules/Apollo/Identity` se conserva en el Tramo 1 y lo pendiente de APOLLO-020 sigue detenido hasta que el propietario lo reactive.
- La adopción de Keycloak se reevalúa únicamente cuando se incorpore Krayin (spike S3, `#184`) o al abrir portales externos (B2B/B2C). Superado en parte por la precisión de 2026-12-24: sin Krayin, solo cuentan los portales externos.

### Precisión del propietario (2026-12-24) — Cierre de S3 (`#184`) y CRM fuera del MVP

- Con base en [la nota del spike S3](../audits/krayin-spike-2026-12.md), se **descarta Krayin CRM** y se cierra `#184` (`APOLLO-068`, aceptando la omisión de la Fase 2 ante los bloqueantes hallados en código).
- El CRM completo (`M5`, `#36` a `#43`) sale del MVP y pasa a después del MVP (`tras-mvp`). No se elige todavía cómo implementarlo; cuando se retome, el punto de partida es CRM propio según la regla de §5.
- Keycloak sigue aplazado y, al descartarse Krayin, solo se reevalúa al abrir portales externos (B2B/B2C).
- El perfil `Ventas` (`Sales`) y sus capacidades ya integrados en `modules/Apollo/Identity` se conservan sin modificar código.
