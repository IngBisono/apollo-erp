# M0: cierre verificado — 2026-10-06

M0 tiene sus ocho tareas completadas: APOLLO-001/002 y APOLLO-010–015. M1 sigue en curso. Esto no certifica los módulos turísticos, una migración ni producción.

## Último bloqueo resuelto

La API de GitHub confirma `main: protected=true` y el ruleset activo [Apollo main protection #24605906](https://github.com/IngBisono/apollo-erp/rules/24605906):

- Solo `refs/heads/main`, sin actores con bypass.
- PR obligatorio, conversaciones resueltas y checks estrictos de GitHub Actions: `planning-baseline`, `legal-inventory`, `frontend-lab` y `core-foundation`.
- Borrado y force-push bloqueados.
- Cero aprobaciones formales por trabajar con una sola cuenta; revisión del diff y pruebas antes de fusionar sigue siendo obligatoria.

Es un ruleset, no protección clásica. Que el objeto de protección clásica muestre `enabled=false` no contradice la protección efectiva confirmada por la rama y el ruleset. No se cambiaron visibilidad, colaboradores ni credenciales.

## Evidencia técnica

- Se conservan las entregas y pruebas de [la verificación del 2026-10-05](m0-verification-2026-10-05.md): Aureus fijado, extensión externa, laboratorio React/API/PostgreSQL/outbox y SBOM.
- Los cuatro workflows de push a `main` `9eafff2bb3ef8233722f6fb1386e431b8c14eccc` pasaron: [Baseline](https://github.com/IngBisono/apollo-erp/actions/runs/37520331555), [Legal](https://github.com/IngBisono/apollo-erp/actions/runs/37520331736), [Frontend](https://github.com/IngBisono/apollo-erp/actions/runs/37520331572) y [Core](https://github.com/IngBisono/apollo-erp/actions/runs/37520331570).
- Clon remoto nuevo de ese SHA: árbol limpio, sin `.env` ni checkout upstream versionados; baseline, coherencia documental y mapeo de 64 issues/11 milestones aprobados.
- En local se repitieron las pruebas legales y el inventario determinista: cero fallos y 577 componentes verificados. NativePHP/Barcode siguen excluidos temporalmente por ADR-0018; la PWA posterior no requiere esas dependencias.
- [APOLLO-010](https://github.com/IngBisono/apollo-erp/issues/3) conserva el cierre y la evidencia del PR de reconciliación; [M0](https://github.com/IngBisono/apollo-erp/milestone/1) es el seguimiento remoto autoritativo.

No queda una acción del propietario pendiente para proteger `main`. Travel Easy sigue siendo la fuente operativa oficial; PWA, portales y producción mantienen su secuencia posterior.
