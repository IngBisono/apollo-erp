# Gates: APOLLO-014 persistent technical laboratory

Scope: the existing React laboratory lists, creates and edits synthetic zones through Apollo PHP, PostgreSQL and transactional outbox; no production or business modules.

- [x] G1: Framework-independent use cases work with a repository double and preserve architecture boundaries
  CHECK: node scripts/verify-lab.mjs unit
  EXPECT: Apollo lab unit and architecture verified
  EVIDENCE: automatic-evidence=v1; definition-sha256=b311c836c9005f5c2951d62f6a60ee095060a1f14a5e5a7f82eab7738722d8ce; exit=0; EXPECT=matched; output-sha256=ea3643c36b3fb9d3a5dbae4538c43aea89af12e8bab12617086b3fe54c976ea8; output-bytes=73; shell=C:\WINDOWS\system32\cmd.exe; cwd=C:\Users\javie\Proyectos\Alcega\ERP_Alcega; path=26a68fa96250/59 entries

- [x] G2: PHP syntax, format, static analysis and existing core quality pass
  CHECK: node scripts/verify-lab.mjs quality
  EXPECT: Apollo lab quality verified
  EVIDENCE: automatic-evidence=v1; definition-sha256=b80bbaea8f496855a7b6a96eaac885de313213ae92ebce7273c4b3af34c21929; exit=0; EXPECT=matched; output-sha256=fa39948bb5ee91141cf3d6e67af41483888a14f453fca67fb617b82f253e8d23; output-bytes=155; shell=C:\WINDOWS\system32\cmd.exe; cwd=C:\Users\javie\Proyectos\Alcega\ERP_Alcega; path=26a68fa96250/59 entries

- [x] G3: PostgreSQL writes and events are atomic, conflicts are rejected, HTTP contract and real browser flow pass
  CHECK: node scripts/verify-lab.mjs integration
  EXPECT: Apollo persistent lab integration verified
  EVIDENCE: automatic-evidence=v1; definition-sha256=f8300eab403806221a97d28fd0397f8075540e098a0dc4a5d4bfb577ec4781cf; exit=0; EXPECT=matched; output-sha256=4a23ec73772f67b86da95f4f4e0c7043ec71c20bcb5a6ab9a99b1193e501c278; output-bytes=865; shell=C:\WINDOWS\system32\cmd.exe; cwd=C:\Users\javie\Proyectos\Alcega\ERP_Alcega; path=26a68fa96250/59 entries

- [x] G4: Existing frontend contract, component tests and production build remain valid
  CHECK: npm run verify && npm test
  CWD: apps/backoffice
  EXPECT: Test Files
  EVIDENCE: automatic-evidence=v1; definition-sha256=95e865583cdb4968c48b6989e6494e1e152eb2b291144d75ea27b2757213aa42; exit=0; EXPECT=matched; output-sha256=78fa1ce415adbc0f38586c25485a19e2699577a4e58c380d9298e9e400658fb6; output-bytes=931; shell=C:\WINDOWS\system32\cmd.exe; cwd=C:\Users\javie\Proyectos\Alcega\ERP_Alcega\apps\backoffice; path=26a68fa96250/59 entries

- [x] G5: Aureus checkout retains its approved integrity
  CHECK: node scripts/verify-core.mjs integrity
  EXPECT: Apollo core integrity verified
  EVIDENCE: automatic-evidence=v1; definition-sha256=c874aa9fcc1ec3483b9a0ade28002f8a1e564a9d0d5f6dbc8edbccc3bc13065b; exit=0; EXPECT=matched; output-sha256=536eb758a1ea92dfd49020a26f76ac2fe98a0509b19634d642aa1434a66ecd28; output-bytes=31; shell=C:\WINDOWS\system32\cmd.exe; cwd=C:\Users\javie\Proyectos\Alcega\ERP_Alcega; path=26a68fa96250/59 entries

- [x] G6: Delivery, limitations and reproducible verification are documented and tracked in GitHub
  EVIDENCE: 2026-10-05: guide docs/development/persistent-laboratory.md, OpenAPI and task state reconciled; documentation-coherence and planning-baseline checks passed; issue #7 updated and PR https://github.com/IngBisono/apollo-erp/pull/68 opened on the APOLLO-012 dependency branch. Mobile 320px and desktop 1440px screenshots reviewed after the real PostgreSQL browser flow. No new dependencies or upstream modifications; the prior audit report is preserved outside these commits.
