import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repository = 'IngBisono/apollo-erp';
const requirePublished = process.argv.includes('--require-published');

async function load(relativePath) {
  return readFile(resolve(repositoryRoot, relativePath), 'utf8');
}

function ensure(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

const [todo, trackerText] = await Promise.all([
  load('tasks/todo.md'),
  load('tasks/github-tracker.json'),
]);
const tracker = JSON.parse(trackerText);
const taskMatches = [...todo.matchAll(/^### (APOLLO-\d{3}) — (.+)$/gm)];
const tasks = taskMatches.map((match) => ({ id: match[1], title: match[2].trim() }));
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

console.log(`Apollo GitHub tracker verified (${tasks.length} issues, ${tracker.milestones.length} milestones)`);
