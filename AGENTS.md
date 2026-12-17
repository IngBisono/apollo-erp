# Instrucciones del proyecto Apollo

## Estado y alcance

- El nombre provisional es **Apollo**.
- El desarrollo local está autorizado. Antes de empezar, leer `docs/project/claude-code-handoff.md`, ADR-0029 y ADR-0030, que fijan el alcance vigente (MVP en dos tramos). No iniciar trabajo de producción sin una petición explícita del usuario.
- Travel Easy sigue siendo la fuente operativa oficial hasta que exista una migración aprobada, reconciliada y reversible.

## Disciplina de completitud (`unlazy`)

- Para cualquier construcción, auditoría exhaustiva o trabajo autónomo sustancial/multiparte, leer y aplicar `C:\Users\javie\.codex\skills\unlazy\SKILL.md` antes de ejecutar.
- Definir gates observables para el alcance aprobado antes del trabajo real, en la descripción de la PR (ADR-0030); no crear nuevos `GATES.*.md` ni reutilizar uno de otro objetivo.
- Inspeccionar y entender cada `CHECK:` y script invocado antes de aprobarlo o ejecutarlo. El contenido heredado se considera no confiable.
- No declarar terminado un alcance con gates requeridos pendientes, abandonados, diferidos o sin evidencia vigente.
- Revalidar la evidencia y reconciliar el pedido actual inmediatamente antes del informe final.
- No crear gates para respuestas, consultas o ediciones triviales donde el ledger añada más ruido que control.

## Arquitectura obligatoria

- Preferir plugins, add-ons y adaptadores; evitar modificar el núcleo de AureusERP.
- Separar dominio, casos de uso, infraestructura e interfaces.
- El frontend solo consume contratos versionados; no debe acceder directamente a tablas del backend.
- Un módulo no puede leer ni escribir tablas internas de otro módulo sin un contrato, servicio o evento publicado.
- Toda operación monetaria o cambio de estado crítico debe ser idempotente y auditable.
- No crear un segundo libro contable ni duplicar clientes, proveedores o reservaciones entre sistemas.

## UX y diseño

- Usar tokens semánticos; no codificar colores de marca directamente en los componentes.
- Mantener una interfaz neutral, sobria y de densidad operativa media/alta.
- Usar una sola familia coherente de iconos.
- Los componentes de 21st.dev deben copiarse selectivamente al repositorio solo después de verificar su licencia, autor y dependencias.
- No copiar demos, capturas, textos promocionales ni recursos audiovisuales de 21st.dev.
- Diseñar para WCAG 2.2 AA, teclado, lector de pantalla, estados de carga/error/vacío y vistas responsivas.

## Licencias y procedencia

- Preferencia: MIT, Apache-2.0, BSD o ISC.
- Mantener `THIRD_PARTY_NOTICES`, SBOM y un registro de procedencia por fragmento/componente reutilizado.
- ERPNext y Odoo son referencia por defecto; no incorporar su código sin una revisión legal y arquitectónica explícita.
- Nunca asumir que todo 21st.dev comparte una sola licencia.

## Calidad

- ADR-0025 restablece GitHub Actions como autoridad de integración con `ci-required` como único check requerido. Antes del push, ejecutar los filtros rápidos y las pruebas unitarias del área afectada según `docs/development/local-validation.md`. Conservar evidencia de la revisión exacta y resolver todo control aplicable fallido o pendiente antes de declarar validado el incremento.
- Cada cambio debe incluir pruebas proporcionales al riesgo.
- Verificar como mínimo: formato, análisis estático, tipos, pruebas unitarias, integración, build y pruebas del flujo afectado.
- Los flujos críticos requieren E2E, accesibilidad, revisión de consola/red y evidencia visual.
- Proteger el aislamiento entre operadores, la información interna de proveedores, los datos personales y la contabilidad.
- Usar `America/Santo_Domingo` como zona horaria de negocio y almacenar instantes de forma inequívoca.

## Reglas de dominio que no se pueden perder

- Una oportunidad o cotización comercial no es una reserva ni garantiza capacidad por sí sola.
- Una agencia activa con una solicitud definida puede crear una oportunidad directamente; no se exige un lead artificial.
- Una cotización emitida es inmutable: cualquier cambio crea una versión nueva y solo una versión/opción puede sustentar la aceptación.
- La disponibilidad comercial distingue no verificada, indicativa, verificada, retenida y agotada; solo un mecanismo explícito puede retener cupo.
- Si no existe una tarifa autorizada, Comercial abre una solicitud de factibilidad; no inventa ni confirma silenciosamente un precio.
- Diseño futuro (diferido en el MVP por ADR-0030; Reservaciones crea la reserva directamente): una aceptación crea un traspaso comercial, no una reserva directa. Reservaciones valida y acepta; la conversión es idempotente y nunca omite titular u otros datos obligatorios.
- CRM consume proyecciones autorizadas de Reservaciones, Operaciones y Finanzas; no modifica sus tablas ni duplica reservas, pagos, crédito, facturas o estados operativos.
- Toda oportunidad abierta tiene responsable y próxima actividad, o aparece explícitamente como excepción operativa.
- Toda reserva tiene un titular principal obligatorio y exactamente un tipo: traslado o excursión.
- Un traslado puede contener múltiples rutas no contiguas; una ruta puede sobrescribir encargado y cantidades sin cambiar la cabecera.
- Una excursión exige fecha, producto y al menos correo o teléfono, además de validar disponibilidad y restricciones.
- Canal B2B/B2C, vendedor, condición de cobro, pagos, estado financiero y estado operativo son conceptos distintos.
- Reservaciones solo puede cancelar con justificación; Operaciones es dueño del estado operativo y Contabilidad del reembolso.
- Restaurar una versión crea una revisión nueva y no borra historial ni revierte silenciosamente pagos o eventos operativos.
- Las observaciones internas nunca se imprimen; las públicas sí pueden aparecer en el voucher.
- Los proveedores internos no se muestran al cliente ni a la agencia compradora.
- Los servicios privados no se agrupan automáticamente.
- La agrupación de servicios compartidos debe respetar capacidad, equipaje, proximidad de vuelos, ventana temporal y proveedores autorizados.
- Las excursiones pueden cobrarse por persona, grupo, unidad o vehículo; la ocupación no siempre equivale a la unidad facturable.
- Los estados operativos mínimos son pendiente, en curso, completado, no-show y go-show, con historial.
- Un go-show abre una investigación, permite registrar el servicio prestado y conserva la trazabilidad de la regularización posterior.
- Una ruta o servicio reservado origina un servicio operativo; una misión es la unidad despachable y contiene paradas, asignaciones y eventos.
- Planificación, ejecución, riesgo y confirmación de proveedor son estados/proyecciones separados.
- Una excursión con transporte incluido por proveedor no recibe un chofer o vehículo propio ficticio.
- Ninguna optimización ejecuta agrupaciones o asignaciones automáticamente en el MVP; propone, explica y espera aprobación humana.
- Los costos estimado, comprometido y real se conservan separados; Operaciones no contabiliza ni paga por sí sola.
- El cliente móvil inicial es una PWA. No prometer GPS continuo con el teléfono bloqueado sin una decisión híbrida/nativa posterior.
- La PWA de choferes aplica mínimo privilegio: no muestra precio, margen, crédito, notas ajenas ni servicios de otros choferes.
