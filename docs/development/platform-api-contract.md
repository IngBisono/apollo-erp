# Contrato API interno de plataforma

Avance parcial de APOLLO-022 (#11), **no completa APOLLO-022 ni M1**.
El borrador `docs/contracts/platform-v1.openapi.json` describe los endpoints
actuales de sesión e identidad. No cubre módulos de negocio todavía inexistentes.

## Generación y cliente

`tools/api-contracts` tiene un lock y compilador independientes del frontend.
Desde la raíz del repositorio:

```text
npm --prefix tools/api-contracts ci --ignore-scripts
npm --prefix apps/backoffice ci --ignore-scripts
npm --prefix tools/api-contracts run generate
npm --prefix tools/api-contracts run verify
node --test tests/contracts/platform-inventory.test.mjs
```

La generación solo permite referencias locales; rechaza referencias externas o
inexistentes antes de invocar el generador. `check` compara el resultado exacto,
sin editarlo. CI queda configurada para repetir esa comprobación, sus controles
negativos y la comparación con las rutas reales de Laravel. Los tipos
generados no se formatean manualmente, pero sí se compilan con TypeScript real
del frontend. Los controles de tipos rechazan rutas y roles inexistentes,
escrituras sobre el journal y solicitudes sin CSRF o membresía requerida.

`createPlatformClient` acepta únicamente el origen confiable de despliegue,
HTTPS (HTTP solo en loopback), sin credenciales, ruta, query ni fragmento.
Envía cookies de mismo origen; no sigue redirecciones ni reintenta solicitudes.
CSRF y contexto de membresía se proporcionan expresamente conforme al contrato.
No guarda credenciales o tokens en almacenamiento del navegador ni registra
cuerpos HTTP. El cliente no valida esquemas en runtime: los tipos por sí solos
no prueban que la respuesta del backend cumpla el contrato.

## Límites pendientes

Antes de cerrar APOLLO-022 faltan conformidad de respuestas HTTP reales positivas
y negativas, normalización de errores y fechas, verificación de compatibilidad
entre versiones y documentación local navegable sin peticiones a terceros.
Toda futura ruta de soporte o recuperación debe ampliar el mismo contrato.
Las excepciones legales exactas y avisos están descritos en ADR-0020; no se
extienden al runtime ni a otras versiones.
