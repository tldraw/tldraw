import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// Actions indexes PR runs by the head commit, but checkout tests GitHub's synthetic
// merge commit. Its SHA is recorded in the checkout step name. A matching head
// alone would miss changes to main or other PRs ahead of this one in the queue.
export function findRun({ ref, repo, workflow, job, tree, api }) {
	const number = /^gh-readonly-queue\/main\/pr-(\d+)-[a-f0-9]+$/.exec(ref)?.[1]
	if (!number) return
	const pr = api(`pulls/${number}`)
	if (pr.base.ref !== 'main' || pr.head.repo?.full_name !== repo) return

	const { workflow_runs: runs } = api(
		`actions/workflows/${workflow}/runs?event=pull_request&head_sha=${pr.head.sha}&per_page=1`
	)
	const run = runs[0]
	if (run?.conclusion !== 'success' || run.head_repository?.full_name !== repo) return

	// A green workflow can include skipped jobs (path filters, forks).
	const { jobs } = api(`actions/runs/${run.id}/jobs`)
	const tested = jobs.find((j) => j.name === job && j.conclusion === 'success')
	const prefix = `Check out refs/pull/${number}/merge at `
	const checkout = tested?.steps.find(
		(s) => s.conclusion === 'success' && s.name.startsWith(prefix)
	)
	const sha = checkout?.name.slice(prefix.length)
	if (!sha || !/^[a-f0-9]{40}$/.test(sha)) return
	const commit = api(`git/commits/${sha}`)
	if (commit.parents[1]?.sha === pr.head.sha && commit.tree.sha === tree) return run.html_url
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const {
		GITHUB_REPOSITORY: repo,
		GITHUB_REF_NAME: ref,
		GITHUB_OUTPUT,
		GITHUB_STEP_SUMMARY,
	} = process.env
	try {
		const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim()
		const url = findRun({
			ref,
			repo,
			tree,
			workflow: process.argv[2],
			job: process.argv[3],
			api: (path) =>
				JSON.parse(
					execFileSync('gh', ['api', `repos/${repo}/${path}`], { encoding: 'utf8', timeout: 10000 })
				),
		})
		if (url) {
			appendFileSync(
				GITHUB_STEP_SUMMARY,
				`[Passed on the same tree](${url}) (\`${tree}\`). Re-run the queue workflow to force fresh checks.\n`
			)
			appendFileSync(GITHUB_OUTPUT, 'matched=true\n')
		} else {
			console.log(`No successful PR run for tree ${tree}. Running checks.`)
		}
	} catch (error) {
		console.warn('Could not verify the PR run. Running checks.', error.message)
	}
}
