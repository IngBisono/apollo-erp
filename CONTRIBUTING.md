# Contribuir a Apollo

Apollo todavia esta en preparacion de su linea base tecnica. Ningun cambio a este repositorio autoriza por si solo implementar, publicar o migrar datos de negocio.

## Flujo de trabajo

1. Crear una rama corta desde `main` con prefijo `feat/`, `fix/`, `docs/`, `test/`, `chore/` o `security/`.
2. Mantener cada commit enfocado y usar un mensaje imperativo compatible con Conventional Commits.
3. No modificar el nucleo de AureusERP. Las extensiones de Apollo deben vivir en plugins, adaptadores o contratos propios.
4. Agregar pruebas proporcionales al riesgo y ejecutar las verificaciones del area afectada antes de abrir un pull request.
5. Documentar decisiones arquitectonicas o incompatibilidades relevantes mediante un ADR.

## Controles minimos

Antes de publicar una rama:

```powershell
git diff --check
node scripts/verify-planning-baseline.mjs
```

Cuando exista codigo ejecutable, el pull request tambien debe pasar formato, analisis estatico, tipos, pruebas unitarias, integracion, build, auditoria de dependencias y verificacion de licencias.

## Seguridad y datos

- Nunca confirmar `.env`, credenciales, tokens, claves privadas, volcados de bases de datos ni datos reales de pasajeros.
- Usar datos sinteticos o anonimizados en pruebas y evidencias.
- Reportar una vulnerabilidad de forma privada segun `SECURITY.md`.
- Toda dependencia o fragmento reutilizado exige procedencia, licencia y obligaciones registradas.
