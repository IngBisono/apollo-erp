import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const workflow = readFileSync(new URL('../../.github/workflows/claude-review.yml', import.meta.url), 'utf8');

test('el revisor fija las acciones externas por SHA y versión', () => {
  const pins = [...workflow.matchAll(/uses: (\S+)@([a-f0-9]{40}) # v\d+\.\d+\.\d+/g)];
  assert.deepEqual(pins.map((pin) => pin[1]), ['actions/checkout', 'anthropics/claude-code-action']);
  assert.equal([...workflow.matchAll(/\buses:/g)].length, pins.length);
  assert.match(workflow, /persist-credentials: false/);
});

test('el revisor excluye forks en ambos disparadores', () => {
  assert.doesNotMatch(workflow, /\bpull_request_target\b|\bsynchronize\b/);
  assert.match(workflow, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
  assert.match(workflow, /\.head\.repo\.full_name == \$repo/);
  assert.match(workflow, /allow_fork_prs: false/);
});
