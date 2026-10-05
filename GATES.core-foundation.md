# Gates: APOLLO-011 — base ejecutable y adopción de AureusERP

OWNS: apps/apollo/**, modules/Apollo/Platform/**, scripts/core/**, scripts/setup-core.mjs, scripts/verify-core.mjs, tests/core/**, docs/development/**, docs/decisions/0017-*, docs/audits/**, tasks/plan.md, tasks/todo.md, README.md, CONTRIBUTING.md, THIRD_PARTY_NOTICES.md, .gitignore, .github/workflows/core.yml, GATES.core-foundation.md

Scope: iniciar el desarrollo mediante una base local reproducible sobre el upstream fijado, extensión Apollo externa al núcleo y evaluación verificable de permisos, multiempresa y libro contable para APOLLO-011.

- [x] G1: el checkout conserva el commit autorizado y únicamente el parche de seguridad aprobado
  CHECK: node scripts/verify-core.mjs integrity
  EXPECT: Apollo core integrity verified
  EVIDENCE: automatic-evidence=v1; definition-sha256=c874aa9fcc1ec3483b9a0ade28002f8a1e564a9d0d5f6dbc8edbccc3bc13065b; exit=0; EXPECT=matched; output-sha256=536eb758a1ea92dfd49020a26f76ac2fe98a0509b19634d642aa1434a66ecd28; output-bytes=31; shell=C:\WINDOWS\system32\cmd.exe; cwd=C:\Users\javie\Proyectos\Alcega\ERP_Alcega; path=60df82f83e21/59 entries

- [x] G2: las pruebas del instalador rechazan destinos o revisiones incompatibles
  CHECK: node --test tests/core/setup.test.mjs
  EXPECT: fail 0
  EVIDENCE: automatic-evidence=v1; definition-sha256=9fee730ee7b743f3553800bab83922630ce184a4b69067390cfc3a15ab19db63; exit=0; EXPECT=matched; output-sha256=4ea83fecedda6e2bbfa9308e5780c09bca7a729352d264197f3cba9b2538aa4f; output-bytes=1044; shell=C:\WINDOWS\system32\cmd.exe; cwd=C:\Users\javie\Proyectos\Alcega\ERP_Alcega; path=60df82f83e21/59 entries

- [x] G3: la extensión Apollo arranca y supera sintaxis, formato PHP y análisis estático
  CHECK: node scripts/verify-core.mjs quality
  EXPECT: Apollo core quality verified
  EVIDENCE: automatic-evidence=v1; definition-sha256=d70731505dffb4dec49bc9c13071c86b24e30ca541e2691ba19f2ffd2bb31c32; exit=0; EXPECT=matched; output-sha256=fe2f64e74a2ca3432accc33ec4abd9e33c69fab4c28bca167310b73f7f36fde6; output-bytes=78; shell=C:\WINDOWS\system32\cmd.exe; cwd=C:\Users\javie\Proyectos\Alcega\ERP_Alcega; path=60df82f83e21/59 entries

- [x] G4: PostgreSQL desechable supera la integración de Apollo y pruebas upstream de permisos, empresas y contabilidad
  CHECK: node scripts/verify-core.mjs integration
  EXPECT: Apollo core integration verified
  EVIDENCE: automatic-evidence=v1; definition-sha256=4eca9ee25500de07b3cbbf0fedef979e697b688b2056446d5a010746bed4d98b; exit=0; EXPECT=matched; output-sha256=ae78262287277913730b7e065a076a4e2ca5d0d1835b2f032ed67559e7faca03; output-bytes=25589; shell=C:\WINDOWS\system32\cmd.exe; cwd=C:\Users\javie\Proyectos\Alcega\ERP_Alcega; path=60df82f83e21/59 entries

- [x] G5: el lock instalado no contiene avisos de seguridad conocidos
  CHECK: node scripts/verify-core.mjs audit
  EXPECT: Apollo core dependencies verified
  EVIDENCE: automatic-evidence=v1; definition-sha256=87cedb796c0b501e6bf0a065ef7803b253796b8cf45c60ab0f7c6adcb1af96af; exit=0; EXPECT=matched; output-sha256=df72e12e0419472beb02d2e03d591af2d44a5df7d81dada9f6da954485b4af3f; output-bytes=78; shell=C:\WINDOWS\system32\cmd.exe; cwd=C:\Users\javie\Proyectos\Alcega\ERP_Alcega; path=60df82f83e21/59 entries

- [x] G6: la matriz de adopción y el PR documentan evidencia, límites y tareas siguientes
  EVIDENCE: docs/audits/aureus-adoption.md cubre los 28 manifiestos, distingue PASS local de controles pendientes de producción y enumera los puntos de extensión inspeccionados; ADR-0017 y guía local publicados en PR https://github.com/IngBisono/apollo-erp/pull/66; issue #4 conserva el seguimiento hasta integración. Revisión propia de código, pruebas, límites de datos/credenciales y procedencia completada; los resultados remotos se conservan en Actions del PR.
