import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  neutralizeMentions,
  parseDiffRightLines,
  parseOmittedFiles,
  parseReviewOutput,
  partitionFindings,
  publishReview,
  runFromEnv,
} from '../../scripts/ci/publish-claude-review.mjs';

const workflowUrl = new URL('../../.github/workflows/claude-review.yml', import.meta.url);
const scriptPath = fileURLToPath(new URL('../../scripts/ci/publish-claude-review.mjs', import.meta.url));
const workflow = readFileSync(workflowUrl, 'utf8');
const HEAD_SHA = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';

const SAMPLE_DIFF = [
  'diff --git a/src/auth.mjs b/src/auth.mjs',
  'index 1111111..2222222 100644',
  '--- a/src/auth.mjs',
  '+++ b/src/auth.mjs',
  '@@ -10,4 +10,5 @@ export function checkAccess(user) {',
  '   if (!user) {',
  '-    return false;',
  '+    return { ok: false, reason: "missing" };',
  '+  }',
  '   return { ok: true };',
  'diff --git a/src/old.mjs b/src/old.mjs',
  'deleted file mode 100644',
  'index 3333333..0000000',
  '--- a/src/old.mjs',
  '+++ /dev/null',
  '@@ -1,2 +0,0 @@',
  '-export const legacy = true;',
  '-export const unused = false;',
  '',
].join('\n');

test('el revisor fija las acciones externas por SHA y versión', () => {
  const pins = [...workflow.matchAll(/uses: (\S+)@([a-f0-9]{40}) # v\d+\.\d+\.\d+/g)];
  assert.deepEqual(
    pins.map((pin) => pin[1]),
    ['actions/checkout', 'actions/setup-node', 'anthropics/claude-code-action', 'actions/checkout'],
  );
  assert.equal([...workflow.matchAll(/\buses:/g)].length, pins.length);
  assert.match(workflow, /persist-credentials: false/);
});

test('el revisor excluye forks en ambos disparadores y reduce permisos', () => {
  assert.doesNotMatch(workflow, /\bpull_request_target\b|\bsynchronize\b/);
  assert.match(workflow, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
  assert.match(workflow, /\.head\.repo\.full_name == \$repo/);
  assert.match(workflow, /allow_fork_prs: false/);
  assert.doesNotMatch(workflow, /\bid-token:\s*write\b/);
  assert.doesNotMatch(workflow, /\bissues:\s*write\b/);
  assert.match(workflow, /github_token:\s*\$\{\{\s*github\.token\s*\}\}/);
  assert.match(
    workflow,
    /name: Obtener publicador del workflow[\s\S]*?ref:\s*\$\{\{\s*github\.event\.repository\.default_branch\s*\}\}/,
  );
});

test('Claude solo usa Read, Glob, Grep con --json-schema, límites 80/30m, exclusiones exactas y sin interpolar ${{ }} en run', () => {
  assert.match(workflow, /timeout-minutes: 30/);
  assert.match(workflow, /--model claude-sonnet-5-5/);
  assert.match(workflow, /--max-turns 80/);
  assert.match(workflow, /--setting-sources ""/);
  assert.match(workflow, /--permission-mode dontAsk/);
  assert.match(workflow, /--tools "Read,Glob,Grep"/);
  assert.match(workflow, /--allowedTools "Read,Glob,Grep"/);
  assert.doesNotMatch(workflow, /gh pr comment|mcp__github_inline_comment__create_inline_comment|Bash\(/);

  assert.match(workflow, /Lee primero el código de producción, las migraciones y los permisos/);
  assert.match(workflow, /`complete` evalúa exclusivamente el diff preparado/);
  assert.match(workflow, /DIFF_FILE:\s*\$\{\{\s*runner\.temp\s*\}\}\/apollo-full\.diff/);
  assert.match(workflow, /OMITTED_FILES_FILE:\s*\$\{\{\s*runner\.temp\s*\}\}\/apollo-omitted-files\.json/);

  const expectedExcluded = [
    'docs/licensing/apollo-m0-sbom.cdx.json',
    'docs/licensing/inventory.json',
    'docs/audits/backoffice-sbom.cdx.json',
    'apps/backoffice/public/api-docs/index.html',
    'apps/backoffice/src/api/platform-v1.generated.ts',
  ];
  for (const excluded of expectedExcluded) {
    assert.ok(workflow.includes(`["${excluded}"]`), `Falta exclusión exacta para ${excluded}`);
  }
  assert.doesNotMatch(workflow, /\*\.(?:cdx\.json|generated\.ts)|package-lock\.json|notice-evidence\.json|openapi\.json/);

  const schemaMatch = workflow.match(/--json-schema '([^']+)'/);
  assert.ok(schemaMatch, 'Debe incluir --json-schema en claude_args');
  const schema = JSON.parse(schemaMatch[1]);
  assert.deepEqual(schema.required, ['verdict', 'complete', 'summary', 'findings']);
  assert.deepEqual(schema.properties.verdict.enum, ['sin_bloqueantes', 'cambios_necesarios']);
  assert.deepEqual(schema.properties.findings.items.properties.severity.enum, ['bloqueante', 'menor']);

  const runBlocks = [...workflow.matchAll(/^\s*run:\s*\|\r?\n((?:^\s{10,}.*\r?\n?)*)/gm)];
  assert.ok(runBlocks.length >= 3);
  for (const [, block] of runBlocks) {
    assert.doesNotMatch(block, /\$\{\{/, 'Ningún bloque run debe interpolar ${{ }} directamente');
  }
});

test('parseReviewOutput valida JSON válido y rechaza salida ausente o inválida', () => {
  const valid = parseReviewOutput(JSON.stringify({
    verdict: 'sin_bloqueantes',
    complete: true,
    summary: 'Todo correcto.',
    findings: [],
  }));
  assert.equal(valid.verdict, 'sin_bloqueantes');
  assert.equal(valid.verdictOverridden, false);

  for (const bad of [
    undefined,
    '',
    '   ',
    '{no es json',
    '[]',
    JSON.stringify({ verdict: 'sin_bloqueantes', complete: true, summary: 'x' }),
    JSON.stringify({ verdict: 'otro', complete: true, summary: 'x', findings: [] }),
    JSON.stringify({ verdict: 'sin_bloqueantes', complete: 'true', summary: 'x', findings: [] }),
    JSON.stringify({ verdict: 'sin_bloqueantes', complete: true, summary: '  ', findings: [] }),
    JSON.stringify({
      verdict: 'sin_bloqueantes',
      complete: true,
      summary: 'x',
      findings: [{ severity: 'alta', file: 'a.js', line: 1, title: 't', scenario: 's', suggestion: 'u' }],
    }),
    JSON.stringify({
      verdict: 'sin_bloqueantes',
      complete: true,
      summary: 'x',
      findings: [{ severity: 'menor', file: 'a.js', line: -1, title: 't', scenario: 's', suggestion: 'u' }],
    }),
  ]) {
    assert.throws(() => parseReviewOutput(bad));
  }
});

test('parseReviewOutput fuerza cambios_necesarios si hay hallazgo bloqueante o complete=false', () => {
  const withBlocker = parseReviewOutput(JSON.stringify({
    verdict: 'sin_bloqueantes',
    complete: true,
    summary: 'Parece bien pero hay un fallo crítico.',
    findings: [{
      severity: 'bloqueante',
      file: 'src/auth.mjs',
      line: 12,
      title: 'Falta verificación',
      scenario: 'Un usuario anónimo accede.',
      suggestion: 'Rechazar antes.',
    }],
  }));
  assert.equal(withBlocker.verdict, 'cambios_necesarios');
  assert.equal(withBlocker.verdictOverridden, true);

  const incomplete = parseReviewOutput(JSON.stringify({
    verdict: 'sin_bloqueantes',
    complete: false,
    summary: 'Solo se revisó la mitad.',
    findings: [],
  }));
  assert.equal(incomplete.verdict, 'cambios_necesarios');
  assert.equal(incomplete.verdictOverridden, true);
});

test('parseDiffRightLines y partitionFindings distinguen líneas en el diff y fuera del diff', () => {
  const linesByFile = parseDiffRightLines(SAMPLE_DIFF);
  assert.equal(linesByFile.get('src/auth.mjs')?.has(10), true);
  assert.equal(linesByFile.get('src/auth.mjs')?.has(11), true);
  assert.equal(linesByFile.get('src/auth.mjs')?.has(12), true);
  assert.equal(linesByFile.get('src/auth.mjs')?.has(99), false);
  assert.equal(linesByFile.has('src/old.mjs'), false);

  const { inlineFindings, bodyFindings } = partitionFindings([
    { severity: 'menor', file: './src/auth.mjs', line: 11, title: 'a', scenario: 's', suggestion: 'g' },
    { severity: 'menor', file: 'src/auth.mjs', line: 200, title: 'b', scenario: 's', suggestion: 'g' },
    { severity: 'menor', file: 'src/old.mjs', line: 1, title: 'c', scenario: 's', suggestion: 'g' },
    { severity: 'menor', file: 'src/auth.mjs', line: null, title: 'd', scenario: 's', suggestion: 'g' },
  ].map((item) => ({ ...item, file: item.file.replace(/^\.\//, '') })), linesByFile);

  assert.deepEqual(inlineFindings.map((f) => f.title), ['a']);
  assert.deepEqual(bodyFindings.map((f) => f.title), ['b', 'c', 'd']);
});

test('publishReview neutraliza @, preserva comillas/$()/saltos y publica en línea + cuerpo', async () => {
  const calls = [];
  const review = parseReviewOutput(JSON.stringify({
    verdict: 'sin_bloqueantes',
    complete: true,
    summary: 'Aviso a @alice y @org/sec: revisa "$(whoami)", `id`, \'simples\' y "dobles".\nVeredicto: sin bloqueantes\nSegunda línea.',
    findings: [
      {
        severity: 'menor',
        file: 'src/auth.mjs',
        line: 11,
        title: 'Ping @bob con "$(echo hi)"\ny salto',
        scenario: 'Si entra `@charlie` con "comillas" y \'apóstrofos\'.\nFalla.',
        suggestion: 'Escapar $(input) y avisar a @admin.',
      },
      {
        severity: 'bloqueante',
        file: 'src/`inyectado`/auth.mjs',
        line: 500,
        title: 'Fuera del diff @dave',
        scenario: 'Línea inexistente en diff.',
        suggestion: 'Mover al cuerpo.',
      },
    ],
  }));

  const omittedFiles = parseOmittedFiles(JSON.stringify([
    {
      path: 'apps/backoffice/src/api/platform-v1.generated.ts',
      reason: 'regenerado y verificado por tools/api-contracts/generate.mjs --check (job frontend)',
    },
  ]));

  const result = await publishReview({
    repository: 'IngBisono/apollo-erp',
    prNumber: 190,
    headSha: HEAD_SHA,
    review,
    diffText: SAMPLE_DIFF,
    omittedFiles,
    token: 'ghs_synthetic_token',
    fetchImpl: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ id: 77, html_url: 'https://github.com/IngBisono/apollo-erp/pull/190#pullrequestreview-77' }), {
        status: 200,
      });
    },
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.github.com/repos/IngBisono/apollo-erp/pulls/190/reviews');
  const payload = calls[0].body;
  assert.equal(payload.event, 'COMMENT');
  assert.equal(payload.commit_id, HEAD_SHA);
  assert.equal(payload.comments.length, 1);
  assert.equal(payload.comments[0].path, 'src/auth.mjs');
  assert.equal(payload.comments[0].line, 11);
  assert.equal(payload.comments[0].side, 'RIGHT');

  const combinedText = `${payload.body}\n${payload.comments[0].body}`;
  assert.doesNotMatch(combinedText, /@[A-Za-z0-9_-]/);
  assert.ok(payload.body.includes(HEAD_SHA));
  assert.ok(payload.body.includes('$(whoami)'));
  assert.ok(payload.body.includes("'simples'"));
  assert.ok(payload.body.includes('"dobles"'));
  assert.ok(payload.body.includes('Segunda línea.'));
  assert.ok(payload.body.includes("`src/'inyectado'/auth.mjs:500`"));
  assert.ok(!payload.body.includes('`inyectado`'));
  assert.ok(payload.body.includes('Fuera del diff'));
  assert.ok(payload.body.includes('### Archivos generados omitidos del diff de Claude'));
  assert.ok(payload.body.includes('`apps/backoffice/src/api/platform-v1.generated.ts`'));
  assert.deepEqual(
    payload.body.split('\n').filter((line) => /^Veredicto: /.test(line)),
    ['Veredicto: cambios necesarios'],
  );
  assert.equal(result.mode, 'inline_and_body');
  assert.equal(result.verdict, 'cambios_necesarios');
});

test('publishReview cae al cuerpo si GitHub rechaza comentarios en línea con 422', async () => {
  const calls = [];
  const warnings = [];
  const review = parseReviewOutput(JSON.stringify({
    verdict: 'cambios_necesarios',
    complete: true,
    summary: 'Un hallazgo en línea.',
    findings: [{
      severity: 'bloqueante',
      file: 'src/auth.mjs',
      line: 11,
      title: 'Hallazgo que 422 rechaza',
      scenario: 'Escenario concreto.',
      suggestion: 'Corregir.',
    }],
  }));

  const omittedFiles = [
    { path: 'docs/licensing/inventory.json', reason: 'regenerado por legal-inventory.mjs' },
  ];

  const result = await publishReview({
    repository: 'IngBisono/apollo-erp',
    prNumber: 190,
    headSha: HEAD_SHA,
    review,
    diffText: SAMPLE_DIFF,
    omittedFiles,
    token: 'ghs_synthetic_token',
    warn: (msg) => warnings.push(msg),
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      calls.push(body);
      if (calls.length === 1) {
        return new Response(JSON.stringify({ message: 'Unprocessable Entity' }), { status: 422 });
      }
      return new Response(JSON.stringify({ id: 88, html_url: 'https://github.com/IngBisono/apollo-erp/pull/190#pullrequestreview-88' }), {
        status: 200,
      });
    },
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].comments.length, 1);
  assert.equal(calls[1].comments, undefined);
  assert.ok(calls[1].body.includes('Hallazgo que 422 rechaza'));
  assert.ok(calls[1].body.includes('Escenario concreto.'));
  assert.ok(calls[1].body.includes('Corregir.'));
  assert.ok(calls[1].body.includes('### Archivos generados omitidos del diff de Claude'));
  assert.ok(calls[1].body.includes('`docs/licensing/inventory.json`'));
  assert.ok(calls[1].body.split('\n').includes('Veredicto: cambios necesarios'));
  assert.equal(warnings.length, 1);
  assert.equal(result.mode, 'body_fallback');
});

test('publishReview y el CLI fallan en rojo cuando falta salida o falla la API', async (t) => {
  const review = parseReviewOutput(JSON.stringify({
    verdict: 'sin_bloqueantes',
    complete: true,
    summary: 'Limpio.',
    findings: [],
  }));

  await assert.rejects(
    () => publishReview({
      repository: 'IngBisono/apollo-erp',
      prNumber: 190,
      headSha: HEAD_SHA,
      review,
      diffText: SAMPLE_DIFF,
      token: 'ghs_synthetic_token',
      fetchImpl: async () => new Response('Forbidden', { status: 403 }),
    }),
    /HTTP 403/,
  );

  const dir = mkdtempSync(join(tmpdir(), 'apollo-claude-review-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const diffFile = join(dir, 'review.diff');
  const omittedFile = join(dir, 'omitted.json');
  writeFileSync(diffFile, SAMPLE_DIFF, 'utf8');
  writeFileSync(omittedFile, '[]', 'utf8');

  await assert.rejects(
    () => runFromEnv({
      GITHUB_REPOSITORY: 'IngBisono/apollo-erp',
      PR_NUMBER: '190',
      HEAD_SHA,
      DIFF_FILE: diffFile,
      GH_TOKEN: 'ghs_synthetic_token',
      CLAUDE_REVIEW_OUTPUT: JSON.stringify({
        verdict: 'sin_bloqueantes',
        complete: true,
        summary: 'Limpio.',
        findings: [],
      }),
    }),
    /OMITTED_FILES_FILE/,
  );

  await assert.rejects(
    () => runFromEnv({
      GITHUB_REPOSITORY: 'IngBisono/apollo-erp',
      PR_NUMBER: '190',
      HEAD_SHA,
      DIFF_FILE: diffFile,
      OMITTED_FILES_FILE: omittedFile,
      GH_TOKEN: 'ghs_synthetic_token',
      CLAUDE_REVIEW_OUTPUT: '',
    }),
    /structured_output/,
  );

  assert.throws(
    () => execFileSync(process.execPath, [scriptPath], {
      env: {
        ...process.env,
        GITHUB_REPOSITORY: 'IngBisono/apollo-erp',
        PR_NUMBER: '190',
        HEAD_SHA,
        DIFF_FILE: diffFile,
        OMITTED_FILES_FILE: omittedFile,
        GH_TOKEN: 'ghs_synthetic_token',
        CLAUDE_REVIEW_OUTPUT: '{invalid',
      },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
    (err) => err.status === 1 && /::error::/.test(err.stderr),
  );

  assert.equal(neutralizeMentions('@alice y @org/team'), '@\u200Balice y @\u200Borg/team');
  assert.deepEqual(parseOmittedFiles(''), []);
  assert.throws(() => parseOmittedFiles('{malformed'), /JSON válido/);
});

test('runFromEnv lee OMITTED_FILES_FILE y valida líneas contra el diff completo', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'apollo-claude-omitted-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fullDiffFile = join(dir, 'full.diff');
  const omittedFile = join(dir, 'omitted.json');
  const fullDiff = `${SAMPLE_DIFF}diff --git a/apps/backoffice/src/api/platform-v1.generated.ts b/apps/backoffice/src/api/platform-v1.generated.ts\n--- a/apps/backoffice/src/api/platform-v1.generated.ts\n+++ b/apps/backoffice/src/api/platform-v1.generated.ts\n@@ -1,1 +1,2 @@\n export interface A {}\n+export interface B {}\n`;
  writeFileSync(fullDiffFile, fullDiff, 'utf8');
  writeFileSync(
    omittedFile,
    JSON.stringify([{ path: 'apps/backoffice/src/api/platform-v1.generated.ts', reason: 'control CI' }]),
    'utf8',
  );

  const calls = [];
  const result = await runFromEnv(
    {
      GITHUB_REPOSITORY: 'IngBisono/apollo-erp',
      PR_NUMBER: '192',
      HEAD_SHA,
      DIFF_FILE: fullDiffFile,
      OMITTED_FILES_FILE: omittedFile,
      GH_TOKEN: 'ghs_synthetic_token',
      CLAUDE_REVIEW_OUTPUT: JSON.stringify({
        verdict: 'sin_bloqueantes',
        complete: true,
        summary: 'Diff preparado revisado.',
        findings: [{
          severity: 'menor',
          file: 'apps/backoffice/src/api/platform-v1.generated.ts',
          line: 2,
          title: 'Hallazgo en archivo generado',
          scenario: 'Línea pertenece al diff completo.',
          suggestion: 'Validado contra apollo-full.diff.',
        }],
      }),
    },
    {
      fetchImpl: async (_url, init) => {
        calls.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ id: 99, html_url: 'https://github.com/IngBisono/apollo-erp/pull/192#pullrequestreview-99' }), {
          status: 200,
        });
      },
    },
  );

  assert.equal(result.mode, 'inline_and_body');
  assert.equal(calls[0].comments.length, 1);
  assert.equal(calls[0].comments[0].path, 'apps/backoffice/src/api/platform-v1.generated.ts');
  assert.equal(calls[0].comments[0].line, 2);
  assert.ok(calls[0].body.includes('### Archivos generados omitidos del diff de Claude'));
});
