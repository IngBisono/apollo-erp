import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repository = 'IngBisono/apollo-erp';

async function load(relativePath) {
  return readFile(resolve(repositoryRoot, relativePath), 'utf8');
}

function ensure(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

export async function loadTrackerContext() {
  const [todo, trackerText] = await Promise.all([
    load('tasks/todo.md'),
    load('tasks/github-tracker.json'),
  ]);
  const tracker = JSON.parse(trackerText);
  const taskMatches = [...todo.matchAll(/^### (APOLLO-\d{3}) — (.+)$/gm)];
  const tasks = taskMatches.map((match) => ({ id: match[1], title: match[2].trim() }));

  return { tasks, tracker };
}

export function verifyLocalTracker({ tasks, tracker, requirePublished = false }) {
  const taskById = new Map(tasks.map((task) => [task.id, task]));

  ensure(tracker.schemaVersion === 1, 'schemaVersion debe ser 1');
  ensure(tracker.repository === repository, `repository debe ser ${repository}`);
  ensure(tracker.statusSource === 'github-issues', 'statusSource debe ser github-issues');
  ensure(new Set(tasks.map((task) => task.id)).size === tasks.length, 'tasks/todo.md contiene IDs duplicados');
  ensure(Array.isArray(tracker.milestones), 'milestones debe ser una lista');
  ensure(Array.isArray(tracker.issues), 'issues debe ser una lista');

  const milestoneKeys = new Set(tracker.milestones.map((milestone) => milestone.key));
  ensure(milestoneKeys.size === 11, 'deben existir exactamente 11 milestones únicos');
  for (let index = 0; index <= 10; index += 1) {
    ensure(milestoneKeys.has(`M${index}`), `falta el milestone M${index}`);
  }

  const issueIds = tracker.issues.map((issue) => issue.id);
  ensure(new Set(issueIds).size === issueIds.length, 'el manifiesto contiene IDs de issue duplicados');
  ensure(tracker.issues.length === tasks.length, 'cada tarea debe tener exactamente una entrada de issue');

  for (const task of tasks) {
    const issue = tracker.issues.find((candidate) => candidate.id === task.id);
    ensure(issue, `falta ${task.id} en el manifiesto`);
    ensure(issue.title === task.title, `el título de ${task.id} no coincide con tasks/todo.md`);
    ensure(milestoneKeys.has(issue.milestone), `${task.id} referencia un milestone inexistente`);
    ensure(['open', 'closed'].includes(issue.desiredState), `${task.id} tiene desiredState inválido`);
  }

  for (const issue of tracker.issues) {
    ensure(taskById.has(issue.id), `${issue.id} no existe en tasks/todo.md`);
  }

  if (requirePublished) {
    ensure(tracker.publicationStatus === 'published', 'el tracker remoto todavía no está publicado');
    for (const milestone of tracker.milestones) {
      ensure(Number.isInteger(milestone.number) && milestone.number > 0, `${milestone.key} no tiene número remoto`);
      ensure(
        milestone.url === `https://github.com/${repository}/milestone/${milestone.number}`,
        `${milestone.key} tiene URL remota inválida`,
      );
    }
    for (const issue of tracker.issues) {
      ensure(Number.isInteger(issue.number) && issue.number > 0, `${issue.id} no tiene número remoto`);
      ensure(
        issue.url === `https://github.com/${repository}/issues/${issue.number}`,
        `${issue.id} tiene URL remota inválida`,
      );
    }
  }
}

async function fetchAll({ apiBase, fetchImpl, pathname, token }) {
  const values = [];

  for (let page = 1; ; page += 1) {
    const url = new URL(pathname, apiBase);
    url.searchParams.set('state', 'all');
    url.searchParams.set('per_page', '100');
    url.searchParams.set('page', String(page));
    const response = await fetchImpl(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'apollo-erp-tracker-verifier',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });

    if (!response.ok) {
      const detail = (await response.text()).slice(0, 500);
      throw new Error(`GitHub API respondió ${response.status} para ${pathname}: ${detail}`);
    }

    const pageValues = await response.json();
    ensure(Array.isArray(pageValues), `GitHub API no devolvió una lista para ${pathname}`);
    values.push(...pageValues);
    if (pageValues.length < 100) {
      return values;
    }
  }
}

export async function verifyRemoteTracker({
  apiBase = 'https://api.github.com',
  fetchImpl = fetch,
  tasks,
  token,
  tracker,
}) {
  ensure(token, 'GITHUB_TOKEN es obligatorio para verificar el tracker remoto');
  verifyLocalTracker({ tasks, tracker, requirePublished: true });

  const [remoteMilestones, remoteRecords] = await Promise.all([
    fetchAll({ apiBase, fetchImpl, pathname: `/repos/${repository}/milestones`, token }),
    fetchAll({ apiBase, fetchImpl, pathname: `/repos/${repository}/issues`, token }),
  ]);
  const remoteIssues = remoteRecords.filter((record) => !record.pull_request);
  const milestoneByKey = new Map(tracker.milestones.map((milestone) => [milestone.key, milestone]));

  for (const milestone of tracker.milestones) {
    const remote = remoteMilestones.find((candidate) => candidate.number === milestone.number);
    ensure(remote, `${milestone.key} no existe en GitHub`);
    ensure(remote.title === milestone.title, `${milestone.key} tiene un título remoto distinto`);
  }

  for (const issue of tracker.issues) {
    const remote = remoteIssues.find((candidate) => candidate.number === issue.number);
    const expectedMilestone = milestoneByKey.get(issue.milestone);
    ensure(remote, `${issue.id} no existe en GitHub`);
    ensure(remote.title === `[${issue.id}] ${issue.title}`, `${issue.id} tiene un título remoto distinto`);
    ensure(remote.state === issue.desiredState, `${issue.id} tiene un estado remoto distinto`);
    ensure(remote.milestone, `${issue.id} no tiene milestone remoto`);
    ensure(
      remote.milestone.number === expectedMilestone.number && remote.milestone.title === expectedMilestone.title,
      `${issue.id} tiene un milestone remoto distinto`,
    );
  }
}

async function main() {
  const requirePublished = process.argv.includes('--require-published') || process.argv.includes('--verify-remote');
  const verifyRemote = process.argv.includes('--verify-remote');
  const { tasks, tracker } = await loadTrackerContext();

  verifyLocalTracker({ tasks, tracker, requirePublished });
  if (verifyRemote) {
    await verifyRemoteTracker({
      apiBase: process.env.GITHUB_API_URL || 'https://api.github.com',
      tasks,
      token: process.env.GITHUB_TOKEN,
      tracker,
    });
  }

  const suffix = verifyRemote ? ', remote state confirmed' : '';
  console.log(`Apollo GitHub tracker verified (${tasks.length} issues, ${tracker.milestones.length} milestones${suffix})`);
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  await main();
}
