import assert from 'node:assert/strict'
import test from 'node:test'
import { findRun } from './index.mjs'

const repo = 'org/repo'
const sha = 'a'.repeat(40)
const ref = 'gh-readonly-queue/main/pr-12-abc'
function fixture() {
	const pr = { base: { ref: 'main' }, head: { sha: 'head', repo: { full_name: repo } } }
	const run = {
		id: 1,
		conclusion: 'success',
		head_repository: { full_name: repo },
		html_url: 'https://example.org/run',
	}
	const step = { name: `Check out refs/pull/12/merge at ${sha}`, conclusion: 'success' }
	const job = { name: 'Build', conclusion: 'success', steps: [step] }
	const commit = { parents: [{ sha: 'base' }, { sha: 'head' }], tree: { sha: 'queued' } }
	const responses = {
		'pulls/12': pr,
		'actions/workflows/checks.yml/runs?event=pull_request&head_sha=head&per_page=1': {
			workflow_runs: [run],
		},
		'actions/runs/1/jobs': { jobs: [job] },
		[`git/commits/${sha}`]: commit,
	}
	const args = {
		ref,
		repo,
		workflow: 'checks.yml',
		job: 'Build',
		tree: 'queued',
		api: (path) => responses[path],
	}
	return { args, pr, run, job, step, commit }
}

test('reuses a successful PR merge with the same tree even though the commit differs', () => {
	const { args, run } = fixture()
	assert.equal(findRun(args), run.html_url)
})

for (const [reason, change] of Object.entries({
	'unknown queue ref': ({ args }) => (args.ref = 'main'),
	fork: ({ pr }) => (pr.head.repo.full_name = 'fork/repo'),
	'different base branch': ({ pr }) => (pr.base.ref = 'release'),
	'failed workflow': ({ run }) => (run.conclusion = 'failure'),
	'pending workflow': ({ run }) => (run.conclusion = null),
	'skipped browser job': ({ job }) => (job.conclusion = 'skipped'),
	'different job': ({ job }) => (job.name = 'Other'),
	'skipped checkout': ({ step }) => (step.conclusion = 'skipped'),
	'older workflow without merge SHA': ({ step }) => (step.name = 'Check out code'),
	'another PR on the same head': ({ step }) => (step.name = step.name.replace('/12/', '/13/')),
	'wrong parent': ({ commit }) => (commit.parents[1].sha = 'other'),
	'main advanced or another PR was queued': ({ commit }) => (commit.tree.sha = 'different'),
})) {
	test(`runs fresh checks for ${reason}`, () => {
		const data = fixture()
		change(data)
		assert.equal(findRun(data.args), undefined)
	})
}
