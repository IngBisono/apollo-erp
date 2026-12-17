import { readFileSync } from 'node:fs';

const VALID_VERDICTS = new Set(['sin_bloqueantes', 'cambios_necesarios']);
const VALID_SEVERITIES = new Set(['bloqueante', 'menor']);
const TOP_LEVEL_KEYS = ['verdict', 'complete', 'summary', 'findings'];
const FINDING_KEYS = ['severity', 'file', 'line', 'title', 'scenario', 'suggestion'];
const OMITTED_KEYS = ['path', 'reason'];

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertExactKeys(obj, expectedKeys, label) {
  const actual = Object.keys(obj);
  const missing = expectedKeys.filter((key) => !Object.hasOwn(obj, key));
  if (missing.length > 0) {
    throw new Error(`${label}: faltan campos requeridos (${missing.join(', ')}).`);
  }
  const extra = actual.filter((key) => !expectedKeys.includes(key));
  if (extra.length > 0) {
    throw new Error(`${label}: campos no permitidos (${extra.join(', ')}).`);
  }
}

function assertNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${label} debe ser una cadena no vacía.`);
  }
  return value;
}

function normalizeFilePath(filePath) {
  return filePath.trim().replace(/^\.\//, '');
}

/** Neutralize GitHub @mentions so model output cannot ping users or teams. */
export function neutralizeMentions(text) {
  return String(text).replace(/@/g, '@\u200B');
}

function sanitizeInlineText(text) {
  return neutralizeMentions(String(text).replace(/\r?\n+/g, ' ').trim());
}

function sanitizeMultilineText(text) {
  return neutralizeMentions(String(text).replace(/\r\n/g, '\n').trim())
    .replace(/^([ \t]*(?:>[ \t]*)*)Veredicto:/gmi, '$1Veredicto\u200B:');
}

/** Validate, normalize, and enforce verdict coherence on Claude structured output. */
export function parseReviewOutput(rawOutput) {
  if (typeof rawOutput !== 'string' || rawOutput.trim().length === 0) {
    throw new Error('Falta la salida estructurada (structured_output) de Claude.');
  }

  let parsed;
  try {
    parsed = JSON.parse(rawOutput);
  } catch {
    throw new Error('La salida estructurada de Claude no es JSON válido.');
  }

  if (!isPlainObject(parsed)) {
    throw new Error('La salida estructurada de Claude debe ser un objeto JSON.');
  }
  assertExactKeys(parsed, TOP_LEVEL_KEYS, 'Salida estructurada');

  if (!VALID_VERDICTS.has(parsed.verdict)) {
    throw new Error(`Veredicto inválido en salida estructurada: ${String(parsed.verdict)}.`);
  }
  if (typeof parsed.complete !== 'boolean') {
    throw new Error('El campo complete debe ser booleano.');
  }
  const summary = assertNonEmptyString(parsed.summary, 'El campo summary');

  if (!Array.isArray(parsed.findings)) {
    throw new Error('El campo findings debe ser un arreglo.');
  }

  const findings = parsed.findings.map((item, index) => {
    const label = `findings[${index}]`;
    if (!isPlainObject(item)) {
      throw new Error(`${label} debe ser un objeto.`);
    }
    assertExactKeys(item, FINDING_KEYS, label);

    if (!VALID_SEVERITIES.has(item.severity)) {
      throw new Error(`${label}.severity inválido: ${String(item.severity)}.`);
    }
    const rawFile = assertNonEmptyString(item.file, `${label}.file`);
    const file = normalizeFilePath(rawFile);
    if (file.length === 0) {
      throw new Error(`${label}.file debe ser una ruta válida.`);
    }

    if (item.line !== null && (typeof item.line !== 'number' || !Number.isInteger(item.line) || item.line < 0)) {
      throw new Error(`${label}.line debe ser un entero >= 0 o null.`);
    }
    const line = item.line === 0 ? null : item.line;

    return {
      severity: item.severity,
      file,
      line,
      title: assertNonEmptyString(item.title, `${label}.title`),
      scenario: assertNonEmptyString(item.scenario, `${label}.scenario`),
      suggestion: assertNonEmptyString(item.suggestion, `${label}.suggestion`),
    };
  });

  const hasBlocking = findings.some((finding) => finding.severity === 'bloqueante');
  const verdict = hasBlocking || !parsed.complete ? 'cambios_necesarios' : parsed.verdict;

  return {
    modelVerdict: parsed.verdict,
    verdict,
    verdictOverridden: verdict !== parsed.verdict,
    complete: parsed.complete,
    summary,
    findings,
  };
}

function unquoteGitPath(rawPath) {
  if (!rawPath.startsWith('"') || !rawPath.endsWith('"')) {
    return rawPath;
  }
  const inner = rawPath.slice(1, -1);
  const bytes = [];
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch !== '\\' || i + 1 >= inner.length) {
      bytes.push(...Buffer.from(ch, 'utf8'));
      continue;
    }
    const next = inner[i + 1];
    if (/[0-7]/.test(next)) {
      const octal = inner.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)[0];
      bytes.push(Number.parseInt(octal, 8));
      i += octal.length;
    } else {
      const escapes = { n: 10, r: 13, t: 9, '\\': 92, '"': 34, a: 7, b: 8, f: 12, v: 11 };
      if (Object.hasOwn(escapes, next)) {
        bytes.push(escapes[next]);
      } else {
        bytes.push(...Buffer.from(next, 'utf8'));
      }
      i += 1;
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

/** Parse a unified diff into a map of new-file paths to RIGHT-side line numbers in hunks. */
export function parseDiffRightLines(diffText) {
  const linesByFile = new Map();
  let currentFile = null;
  let newLine = null;
  let inHunk = false;

  for (const rawLine of String(diffText).split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;

    if (line.startsWith('diff --git ')) {
      currentFile = null;
      newLine = null;
      inHunk = false;
      continue;
    }

    if (!inHunk && line.startsWith('+++ ')) {
      const target = unquoteGitPath(line.slice(4).trim());
      if (target === '/dev/null') {
        currentFile = null;
      } else {
        currentFile = target.startsWith('b/') ? target.slice(2) : target;
        if (!linesByFile.has(currentFile)) {
          linesByFile.set(currentFile, new Set());
        }
      }
      continue;
    }

    if (line.startsWith('@@ ')) {
      const match = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (match) {
        newLine = Number.parseInt(match[1], 10);
        inHunk = true;
      } else {
        newLine = null;
        inHunk = false;
      }
      continue;
    }

    if (!inHunk || currentFile === null || newLine === null) {
      continue;
    }

    if (rawLine.startsWith('+') || rawLine.startsWith(' ')) {
      linesByFile.get(currentFile).add(newLine);
      newLine += 1;
    } else if (rawLine.startsWith('-') || rawLine.startsWith('\\')) {
      // Deletion or no-newline marker does not advance RIGHT-side line counter.
    } else {
      inHunk = false;
    }
  }

  return linesByFile;
}

/** Split validated findings into inline-capable (line in diff) and body-only findings. */
export function partitionFindings(findings, diffLinesByFile) {
  const inlineFindings = [];
  const bodyFindings = [];
  for (const finding of findings) {
    const fileLines = diffLinesByFile.get(finding.file);
    if (finding.line !== null && finding.line >= 1 && fileLines?.has(finding.line)) {
      inlineFindings.push(finding);
    } else {
      bodyFindings.push(finding);
    }
  }
  return { inlineFindings, bodyFindings };
}

/** Parse and validate workflow-generated metadata about files omitted from Claude's diff. */
export function parseOmittedFiles(rawOmitted) {
  if (rawOmitted === undefined || rawOmitted === null || String(rawOmitted).trim().length === 0) {
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(rawOmitted);
  } catch {
    throw new Error('La lista de archivos omitidos no es JSON válido.');
  }
  if (!Array.isArray(parsed)) {
    throw new Error('La lista de archivos omitidos debe ser un arreglo JSON.');
  }
  return parsed.map((item, index) => {
    const label = `omittedFiles[${index}]`;
    if (!isPlainObject(item)) {
      throw new Error(`${label} debe ser un objeto.`);
    }
    assertExactKeys(item, OMITTED_KEYS, label);
    const path = normalizeFilePath(assertNonEmptyString(item.path, `${label}.path`));
    if (path.length === 0) {
      throw new Error(`${label}.path debe ser una ruta válida.`);
    }
    return {
      path,
      reason: assertNonEmptyString(item.reason, `${label}.reason`),
    };
  });
}

function sanitizeCodeSpan(text) {
  return sanitizeInlineText(text).replace(/`/g, "'");
}

function formatFindingLocation(finding) {
  const safeFile = sanitizeCodeSpan(finding.file);
  return finding.line !== null ? `${safeFile}:${finding.line}` : safeFile;
}

function formatFullFindingBlock(finding) {
  const location = formatFindingLocation(finding);
  const title = sanitizeInlineText(finding.title);
  const scenario = sanitizeMultilineText(finding.scenario);
  const suggestion = sanitizeMultilineText(finding.suggestion);
  return [
    `- **[${finding.severity}]** \`${location}\` — ${title}`,
    `  - **Escenario:** ${scenario}`,
    `  - **Sugerencia:** ${suggestion}`,
  ].join('\n');
}

function formatInlineCommentBody(finding) {
  const title = sanitizeInlineText(finding.title);
  const scenario = sanitizeMultilineText(finding.scenario);
  const suggestion = sanitizeMultilineText(finding.suggestion);
  return [
    `**[${finding.severity}]** ${title}`,
    '',
    `**Escenario:** ${scenario}`,
    '',
    `**Sugerencia:** ${suggestion}`,
  ].join('\n');
}

/** Build the PR review Markdown body including SHA, summary, findings, omitted files, and exact verdict line. */
export function buildReviewBody({
  review,
  headSha,
  inlineFindings,
  bodyFindings,
  omittedFiles = [],
  includeAllInBody = false,
}) {
  const verdictLine = review.verdict === 'sin_bloqueantes'
    ? 'Veredicto: sin bloqueantes'
    : 'Veredicto: cambios necesarios';

  const sections = [
    '## Revisión automática de Claude',
    '',
    `SHA revisado: \`${headSha}\``,
  ];

  if (!review.complete) {
    sections.push('', '> Revisión incompleta: no se pudo inspeccionar el diff preparado completo; se requieren cambios.');
  }
  if (review.verdictOverridden) {
    sections.push('', '> Coherencia aplicada: el veredicto se fijó en «cambios necesarios» por hallazgos bloqueantes o revisión incompleta.');
  }

  sections.push('', '### Resumen', '', sanitizeMultilineText(review.summary));

  if (omittedFiles.length > 0) {
    const omittedList = omittedFiles
      .map((item) => `- \`${sanitizeCodeSpan(item.path)}\` — ${sanitizeInlineText(item.reason)}`)
      .join('\n');
    sections.push(
      '',
      '### Archivos generados omitidos del diff de Claude',
      '',
      'Omitidos del diff enviado al modelo porque `ci-required` los regenera y compara por completo (`complete` evalúa el diff preparado):',
      '',
      omittedList,
    );
  }

  if (review.findings.length === 0) {
    sections.push('', '### Hallazgos', '', 'Sin hallazgos.');
  } else if (includeAllInBody) {
    sections.push(
      '',
      '### Hallazgos',
      '',
      '> Nota: GitHub rechazó los comentarios en línea; se incluyen todos los hallazgos en este cuerpo.',
      '',
      review.findings.map(formatFullFindingBlock).join('\n\n'),
    );
  } else {
    if (bodyFindings.length > 0) {
      sections.push(
        '',
        '### Hallazgos generales o fuera del diff',
        '',
        bodyFindings.map(formatFullFindingBlock).join('\n\n'),
      );
    }
    if (inlineFindings.length > 0) {
      const inlineList = inlineFindings
        .map((finding) => `- **[${finding.severity}]** \`${formatFindingLocation(finding)}\` — ${sanitizeInlineText(finding.title)}`)
        .join('\n');
      sections.push('', `### Hallazgos en línea (${inlineFindings.length})`, '', inlineList);
    }
  }

  sections.push('', verdictLine);
  return sections.join('\n');
}

async function postPullRequestReview({ apiUrl, repository, prNumber, token, payload, fetchImpl }) {
  const url = `${apiUrl.replace(/\/+$/, '')}/repos/${repository}/pulls/${prNumber}/reviews`;
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'apollo-claude-review',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    body: JSON.stringify(payload),
  });

  const text = await response.text();
  let data = null;
  if (text.length > 0) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  return { ok: response.ok, status: response.status, text, data };
}

/** Publish the validated Claude review via GitHub PR Reviews API, falling back to body-only on 422. */
export async function publishReview({
  repository,
  prNumber,
  headSha,
  review,
  diffText,
  omittedFiles = [],
  token,
  apiUrl = 'https://api.github.com',
  fetchImpl = fetch,
  warn = console.warn,
}) {
  if (typeof repository !== 'string' || !/^[^/\s]+\/[^/\s]+$/.test(repository)) {
    throw new Error(`GITHUB_REPOSITORY inválido: ${String(repository)}.`);
  }
  const normalizedPr = String(prNumber ?? '').trim();
  if (!/^[1-9][0-9]*$/.test(normalizedPr)) {
    throw new Error(`PR_NUMBER inválido: ${String(prNumber)}.`);
  }
  if (typeof headSha !== 'string' || !/^[a-f0-9]{40}$/.test(headSha)) {
    throw new Error(`HEAD_SHA inválido: ${String(headSha)}.`);
  }
  if (typeof token !== 'string' || token.trim().length === 0) {
    throw new Error('Falta GH_TOKEN para publicar la revisión.');
  }

  const diffLinesByFile = parseDiffRightLines(diffText);
  const { inlineFindings, bodyFindings } = partitionFindings(review.findings, diffLinesByFile);
  const comments = inlineFindings.map((finding) => ({
    path: finding.file,
    line: finding.line,
    side: 'RIGHT',
    body: formatInlineCommentBody(finding),
  }));

  const body = buildReviewBody({
    review,
    headSha,
    inlineFindings,
    bodyFindings,
    omittedFiles,
    includeAllInBody: false,
  });

  const initialPayload = comments.length > 0
    ? { commit_id: headSha, event: 'COMMENT', body, comments }
    : { commit_id: headSha, event: 'COMMENT', body };

  const attempt = await postPullRequestReview({
    apiUrl,
    repository,
    prNumber: normalizedPr,
    token,
    payload: initialPayload,
    fetchImpl,
  });

  if (attempt.ok) {
    if (!isPlainObject(attempt.data) || (attempt.data.id === undefined && !attempt.data.html_url)) {
      throw new Error('GitHub API respondió éxito sin identificador de revisión.');
    }
    return {
      mode: comments.length > 0 ? 'inline_and_body' : 'body_only',
      verdict: review.verdict,
      inlineCount: comments.length,
      bodyCount: bodyFindings.length,
      response: attempt.data,
    };
  }

  if (attempt.status === 422 && comments.length > 0) {
    warn('::warning::GitHub rechazó los comentarios en línea (HTTP 422); se publican todos los hallazgos en el cuerpo.');
    const fallbackBody = buildReviewBody({
      review,
      headSha,
      inlineFindings: [],
      bodyFindings: review.findings,
      omittedFiles,
      includeAllInBody: true,
    });
    const fallback = await postPullRequestReview({
      apiUrl,
      repository,
      prNumber: normalizedPr,
      token,
      payload: { commit_id: headSha, event: 'COMMENT', body: fallbackBody },
      fetchImpl,
    });
    if (!fallback.ok) {
      throw new Error(`Error al publicar la revisión en el cuerpo tras rechazo 422 (HTTP ${fallback.status}): ${fallback.text.slice(0, 500)}`);
    }
    if (!isPlainObject(fallback.data) || (fallback.data.id === undefined && !fallback.data.html_url)) {
      throw new Error('GitHub API respondió éxito en fallback sin identificador de revisión.');
    }
    return {
      mode: 'body_fallback',
      verdict: review.verdict,
      inlineCount: 0,
      bodyCount: review.findings.length,
      response: fallback.data,
    };
  }

  throw new Error(`Error al publicar la revisión de PR (HTTP ${attempt.status}): ${attempt.text.slice(0, 500)}`);
}

export async function runFromEnv(env = process.env, deps = {}) {
  const diffPath = env.DIFF_FILE;
  if (!diffPath) {
    throw new Error('Falta DIFF_FILE en el entorno.');
  }
  const omittedPath = env.OMITTED_FILES_FILE;
  if (!omittedPath) {
    throw new Error('Falta OMITTED_FILES_FILE en el entorno.');
  }
  const read = deps.readFileSync ?? readFileSync;
  const diffText = read(diffPath, 'utf8');
  const omittedFiles = parseOmittedFiles(read(omittedPath, 'utf8'));
  const review = parseReviewOutput(env.CLAUDE_REVIEW_OUTPUT);
  return publishReview({
    repository: env.GITHUB_REPOSITORY,
    prNumber: env.PR_NUMBER,
    headSha: env.HEAD_SHA,
    review,
    diffText,
    omittedFiles,
    token: env.GH_TOKEN || env.GITHUB_TOKEN || '',
    apiUrl: env.GITHUB_API_URL || 'https://api.github.com',
    fetchImpl: deps.fetchImpl ?? fetch,
    warn: deps.warn ?? console.warn,
  });
}

if (import.meta.main) {
  runFromEnv()
    .then((result) => {
      const url = result.response?.html_url ?? '';
      console.log(`Revisión publicada (${result.mode}, veredicto=${result.verdict}, en_linea=${result.inlineCount}, cuerpo=${result.bodyCount}) ${url}`.trim());
    })
    .catch((error) => {
      const message = String(error instanceof Error ? error.message : error).replace(/\r?\n/g, ' ');
      console.error(`::error::${message}`);
      process.exitCode = 1;
    });
}
