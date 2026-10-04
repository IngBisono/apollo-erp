# Gates: APOLLO-012 frontend laboratory

Scope: audit Atomic CRM and deliver a Spanish React laboratory against a versioned simulated HTTP contract. This is a partial delivery of APOLLO-012; persistent Apollo backend integration is not included or claimed.

- [x] G1: types, formatting, static checks and production bundle succeed
  CHECK: npm run verify
  CWD: apps/backoffice
  EXPECT: Frontend quality verified
  EVIDENCE: automatic-evidence=v1; definition-sha256=ba16a875d859d52cdfc1991e563bd7f9e1f58c353a41592bb1452956f2c6944b; exit=0; EXPECT=matched; output-sha256=2af33f402db1edb6670538ff411f6c878fcc4fac41f60a541827636839277de2; output-bytes=649; shell=C:\WINDOWS\system32\cmd.exe; cwd=C:\Users\javie\Proyectos\Alcega\ERP_Alcega\apps\backoffice; path=c1f60ab74c68/59 entries

- [x] G2: contract, HTTP simulator and component behavior pass positive and negative tests
  CHECK: npm test
  CWD: apps/backoffice
  EXPECT: Tests
  EVIDENCE: automatic-evidence=v1; definition-sha256=82ca4aa384bf17e156c8bebbff5a5ed99e784d8457a3a442c97c349e6620d491; exit=0; EXPECT=matched; output-sha256=8daaa8ae06d0c875e249a8dcb69f6e4e00f5d95e5bef15cc08c384ac38bdba37; output-bytes=282; shell=C:\WINDOWS\system32\cmd.exe; cwd=C:\Users\javie\Proyectos\Alcega\ERP_Alcega\apps\backoffice; path=c1f60ab74c68/59 entries

- [x] G3: built UI supports create/edit, keyboard, responsive layouts and no external traffic in tested flows
  CHECK: npm run test:e2e
  CWD: apps/backoffice
  EXPECT: Frontend browser verified
  EVIDENCE: automatic-evidence=v1; definition-sha256=608cfc2a14d6b302617ab1b28cbfbc818e40cd48253f20c4cffa30e5d18f6b48; exit=0; EXPECT=matched; output-sha256=2928d21aa912806f2859ae73c2fde911fa0116299f2232c0e28bf477aaacbaa9; output-bytes=1117; shell=C:\WINDOWS\system32\cmd.exe; cwd=C:\Users\javie\Proyectos\Alcega\ERP_Alcega\apps\backoffice; path=c1f60ab74c68/59 entries

- [x] G4: locked dependencies have no known audit findings
  CHECK: npm audit
  CWD: apps/backoffice
  EXPECT: found 0 vulnerabilities
  EVIDENCE: automatic-evidence=v1; definition-sha256=168ed33ae1acf3a7b569c1eb271360102097e4599b5a23bb2b0b1e25c84650e7; exit=0; EXPECT=matched; output-sha256=6d8c5c8f3d7684adb070417bd608d01ae90aa3dc26a65af03ffda4955f38d9a3; output-bytes=24; shell=C:\WINDOWS\system32\cmd.exe; cwd=C:\Users\javie\Proyectos\Alcega\ERP_Alcega\apps\backoffice; path=c1f60ab74c68/59 entries

- [x] G5: provenance, security boundaries, scope limitations and visual evidence are reviewed
  EVIDENCE: 2026-10-04 reviewed Atomic pinned input/license and both excluded telemetry roots; notice copied into dist; SBOM matches lock; no core changes (verify-core integrity passed). Reviewed Chromium captures at 320/768/1024/1440px and keyboard/console/network tests; no page overflow or obscured fields observed. Audit and developer guide explicitly retain real-backend integration, production auth/tenancy, full i18n and screen-reader validation as work outside this laboratory. README/plan/todo distinguish this partial delivery from completion of issue 5; baseline and documentation checks pass.
