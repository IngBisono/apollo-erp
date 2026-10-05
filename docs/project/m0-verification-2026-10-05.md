# M0: estado verificado — 2026-10-05

M0 sigue abierto. Seis de sus ocho tareas están cerradas; no se han construido los módulos turísticos ni desplegado Apollo.

## Completado

- Decisiones del MVP y política de licencias: APOLLO-001/002.
- Base Aureus fijada, matriz de adopción y extensión externa: APOLLO-011, PR #66.
- Laboratorio React y arquitectura HTTP/PostgreSQL/outbox: APOLLO-012/014, PR #67/#68.
- Exclusión de Voyant: APOLLO-013, ADR-0010.
- Corrección del arranque de PostgreSQL en pruebas: PR #70; se espera una consulta TCP a la base exacta, no solamente `pg_isready`.

## Evidencia

Sobre `main` `56a41191e0af83a715e16d185a553333a1913d64`:

- [Baseline](https://github.com/IngBisono/apollo-erp/actions/runs/37348451920), [Frontend](https://github.com/IngBisono/apollo-erp/actions/runs/37348451982) y [Core](https://github.com/IngBisono/apollo-erp/actions/runs/37348451968): todos los pasos aprobados.
- En local: 192 pruebas de permisos/empresas/contabilidad (345 assertions), integración propia, atomicidad, contrato HTTP y siete pruebas Chromium aprobadas. Contenedores desechables eliminados e integridad del núcleo revalidada.
- Clon limpio del mismo commit: instalación de 220 paquetes Composer, integridad, nueve pruebas Node, arquitectura, Pint/PHPStan, instalación npm desde lock, tipos/build y ocho pruebas de componentes aprobados; árbol Git limpio.
- Docker Linux responde como motor `29.6.1`. Se recuperó el arranque apartando únicamente carpetas de sockets inspeccionadas con Desktop detenido. Las tres carpetas de respaldo permanecen recuperables; no se borraron bases, volúmenes ni discos.

## Pendiente para cerrar M0

1. **APOLLO-010 (#3): protección efectiva de `main`.** GitHub todavía informa que las reglas no se aplicarán a este repositorio privado con el plan disponible. No se cambió la cuenta, visibilidad ni organización. Mantener el flujo manual rama → PR → CI verde → merge hasta que sea elegible.
2. **APOLLO-015 (#8): aviso legal ausente.** El borrador [#69](https://github.com/IngBisono/apollo-erp/pull/69) contiene 589 componentes, avisos conservados y once archivos de fuentes correspondientes verificables. `aureuserp/nativephp-remote@v0.1.0` declara MIT pero no aporta aviso íntegro/copyright aplicable. CI lo rechaza. Se necesita evidencia oficial aplicable o una revisión aprobada de la composición; no inventar un aviso ni fusionar el borrador mientras falle.

Travel Easy sigue siendo la fuente operativa. Los portales, PWA y producción mantienen su secuencia posterior.
