import assert from 'node:assert/strict';

import { loadTrackerContext, verifyRemoteTracker } from './verify-github-tracker.mjs';

const { tasks, tracker } = await loadTrackerContext();
const milestoneByKey = new Map(tracker.milestones.map((milestone) => [milestone.key, milestone]));

const validMilestones = tracker.milestones.map((milestone) => ({
  number: milestone.number,
  state: 'open',
  title: milestone.title,
}));
const validIssues = tracker.issues.map((issue) => {
  const milestone = milestoneByKey.get(issue.milestone);
  return {
    milestone: { number: milestone.number, title: milestone.title },
    number: issue.number,
    state: issue.desiredState,
    title: `[${issue.id}] ${issue.title}`,
  };
});

function createFetch({ issues = validIssues, milestones = validMilestones } = {}) {
  return async (input) => {
    const url = new URL(input);
    let body;
    if (url.pathname.endsWith('/milestones')) {
      body = milestones;
    } else if (url.pathname.endsWith('/issues')) {
      body = issues;
    } else {
      return new Response('not found', { status: 404 });
    }
    return new Response(JSON.stringify(body), {
      headers: { 'Content-Type': 'application/json' },
      status: 200,
    });
  };
}

const common = {
  apiBase: 'https://api.github.test',
  tasks,
  token: 'test-token',
  tracker,
};

await verifyRemoteTracker({ ...common, fetchImpl: createFetch() });

const wrongState = structuredClone(validIssues);
wrongState[0].state = wrongState[0].state === 'open' ? 'closed' : 'open';
await assert.rejects(
  verifyRemoteTracker({ ...common, fetchImpl: createFetch({ issues: wrongState }) }),
  /estado remoto distinto/,
);

const wrongIssueMilestone = structuredClone(validIssues);
const issueInAnotherMilestone = validIssues.find(
  (issue) => issue.milestone.number !== wrongIssueMilestone[0].milestone.number,
);
assert(issueInAnotherMilestone, 'el fixture necesita issues en más de un milestone');
wrongIssueMilestone[0].milestone = { ...issueInAnotherMilestone.milestone };
await assert.rejects(
  verifyRemoteTracker({ ...common, fetchImpl: createFetch({ issues: wrongIssueMilestone }) }),
  /milestone remoto distinto/,
);

const wrongMilestoneTitle = structuredClone(validMilestones);
wrongMilestoneTitle[0].title = 'Milestone divergente';
await assert.rejects(
  verifyRemoteTracker({ ...common, fetchImpl: createFetch({ milestones: wrongMilestoneTitle }) }),
  /título remoto distinto/,
);

const wrongIssueTitle = structuredClone(validIssues);
wrongIssueTitle[0].title = '[APOLLO-001] Título divergente';
await assert.rejects(
  verifyRemoteTracker({ ...common, fetchImpl: createFetch({ issues: wrongIssueTitle }) }),
  /título remoto distinto/,
);

console.log('Apollo GitHub remote tracker verifier tested');
