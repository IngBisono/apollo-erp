# Cliente validado de identidad — APOLLO-020

El adaptador TypeScript consume únicamente las tres proyecciones existentes:
`GET /identity`, `GET /identity/context` y `GET /identity/areas/{area}`, bajo
`/api/apollo/v1`. Los tipos proceden del contrato generado, no de tablas backend.
No añade rutas, autentica identidades, concede permisos ni modifica membresías.

El cliente HTTP existente mantiene cookies del mismo origen, `no-store` y rechazo
de redirecciones. El contexto viaja como encabezado `X-Apollo-Membership`, nunca
como credencial en query, URL o almacenamiento del navegador. Cada lectura tiene
cancelación y un límite de quince segundos, sin reintentos.

Las respuestas deben tener estado 200, JSON y claves exactas. Se verifican tipos,
perfiles/versiones, UUID, alcances, capacidades únicas y membresías sin duplicados.
Las capacidades se limitan al perfil/paquete v1 publicado: se rechazan capacidades
desconocidas o de otra área. No se inventan capacidades ausentes ni se conceden
permisos; el servidor sigue autorizando cada solicitud. La suite de navegador con
los cinco perfiles reales verifica la compatibilidad de esta frontera con PHP.
La identidad no puede contener otro operador o asignaciones de otro usuario. El
paquete de cobros solo se admite en Reservaciones; Ventas exige asignación al
usuario actual y los demás perfiles no admiten asignación individual. El contexto
debe coincidir con la membresía solicitada y el operador/usuario conocidos;
su revisión o sucursal pueden cambiar legítimamente respecto a la lista anterior.
El paquete de cobros exige su capacidad y viceversa, salvo Administración, que
recibe esa capacidad en su paquete base. El área autorizada debe coincidir con la
membresía, área y alcance seleccionados y su capacidad de consulta vigente.

Errores válidos conservan solo código/estado; los mensajes visibles son locales.
No se reflejan cuerpos, diagnósticos de transporte o razones de cancelación. Un
consumidor debe retirar su contexto cuando una lectura falla, no dar permisos por
fallback. La validación común de errores se reutiliza en sesiones sin cambiar su
reconciliación de escrituras inciertas.

## Verificación

```text
npm --prefix apps/backoffice test -- --run tests/identity-api.test.ts tests/session-api.test.ts
npm --prefix apps/backoffice run verify
```

Las pruebas cubren proyecciones positivas, rechazo de campos extra/UUID/versiones,
cruces de operador/usuario/área, lista vacía, revisión/sucursal nueva, cancelación,
errores seguros y ausencia de reintentos. La interfaz y navegador se describen en
[acceso interno](session-access-ui.md), como una entrega separada. Este adaptador
no completa APOLLO-020, APOLLO-022, M1 ni habilita usuarios o producción.
