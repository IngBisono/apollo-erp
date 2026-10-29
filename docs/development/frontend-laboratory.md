# Laboratorio local del frontend

APOLLO-012, primera entrega. Permite probar React sin modificar AureusERP ni
utilizar datos de clientes. No sirve para operaciones reales ni producción.

## Arranque

Usar Node **22.23.3** (archivo `.node-version`) y su npm incluido:

```powershell
cd apps/backoffice
npm ci --ignore-scripts
npm run dev
```

Abrir `http://127.0.0.1:4173`, no `localhost` (el simulador valida el host exacto).
El proceso se detiene con Ctrl+C. No requiere PHP, Docker, credenciales o base de datos.
Los datos son sintéticos y se pierden al detener/reiniciar el servidor. Nunca ingresar
datos personales, tarifas reales o información operativa. No publicar este servidor.

## Límites y piezas

- `src/api/zones-v1.ts`: tipos y validadores del contrato **experimental**.
- `src/api/zones-client.ts`: única frontera de red; URLs relativas, respuestas
  validadas, cancelación de lecturas y timeout de 15 segundos. Sin reintentos automáticos.
- `src/features/zones`: presentación y coordinación de la vista. Recibe `ZonesApi`
  por inyección; no importa el simulador ni conoce la persistencia.
- `lab/`: doble HTTP de desarrollo cargado únicamente por Vite; almacenamiento
  en memoria, hasta 100 filas. No entra en `dist/assets`.
- `src/styles.css`: tokens semánticos provisionales; no es la marca definitiva.
- Primitiva Input adaptada de Atomic CRM y una sola familia de iconos (Lucide).
  Sin root de Atomic, Supabase, píxeles de telemetría ni recursos remotos.

## Contrato HTTP del laboratorio

| Método y ruta | Entrada | Salida |
| --- | --- | --- |
| `GET /api/lab/v1/zones?page=1` | Página desde 1; tamaño fijo 10 | `{ data: Zone[], page, total }` |
| `POST /api/lab/v1/zones` | `{ code, name }` | 201, `Zone` |
| `PUT /api/lab/v1/zones/{id}` | `{ code, name, version }` | 200, `Zone` con versión incrementada |

`Zone` contiene `id`, `code`, `name`, `version`. Código único: 2–12 caracteres
`A-Z`, `0-9`, guion. Nombre: 2–80 caracteres sin espacios extremos. Los campos
desconocidos de escritura se rechazan. Las entradas y respuestas se validan.

Errores: `{ error: { message } }`; 400 JSON inválido, 403 origen/cabecera no
permitidos, 404 inexistente, 405 método no permitido, 409 duplicado/conflicto/límite,
413 solicitud demasiado grande, 415 tipo de contenido, 422 validación y 500 genérico.

Escrituras exigen `Content-Type: application/json`; todas las peticiones API llevan
`X-Apollo-Lab: 1`. Host, conexión loopback y origen se validan; no hay CORS abierto.
**Esto no es autenticación ni autorización:** cualquier proceso local puede usar el
simulador. No se habilita ninguna ruta del ERP o panel administrativo upstream.

POST no es seguro para reintentar automáticamente. Ante resultado desconocido,
comprobar primero el listado; el código único impide repetir la misma zona.
PUT requiere la versión leída: un segundo guardado obsoleto devuelve 409 sin modificar
los datos. Estos mecanismos de laboratorio no sustituyen la idempotencia/auditoría
transaccional que requerirán reservas y pagos.

La UI está en español. La infraestructura completa de traducciones y el diseño
operativo definitivo pertenecen a APOLLO-023; no se añade una dependencia i18n al spike.

## Verificación reproducible

Desde `apps/backoffice`:

```powershell
npm run verify
npm test
npm audit
node ../../scripts/frontend-sbom.mjs --check
npx playwright install chromium
npm run test:e2e
```

E2E inicia y detiene `vite preview` sobre el **build**, en el puerto fijo 4173.
Si ya existe otro proceso allí, falla; no lo mata ni lo reutiliza. Detener primero
el servidor propio de desarrollo. En Ubuntu/Debian local se usa `playwright install --with-deps chromium`.
Las capturas se generan en `test-results`; las trazas se conservan solo al fallar.
Para regenerar el SBOM después de revisar un cambio del lock:
`node ../../scripts/frontend-sbom.mjs`.

La validación local previa al push verifica formato/lint, tipos, bundle, tests,
dependencias, correspondencia SBOM y navegador; véase [guía local](local-validation.md).
GitHub Actions está desactivado. La UI pasa por el simulador HTTP,
no por el backend productivo. APOLLO-014 añade una verificación separada con API PHP
y PostgreSQL desechable; véase [laboratorio persistente](persistent-laboratory.md).
El issue #5 permanece abierto hasta la integración revisada de ambas entregas.
