import { useEffect, useState } from 'react'
import { Menu } from './controls'
import { fetchJson, fmt } from './data'
import { Table } from './results'

interface MicroHistory {
	version: 1
	machine: string
	machineId: string
	node: string
	checked: number
	total: number
	failed: number
	runs: {
		revision: string
		commitDate: string
		unchangedThrough?: string
		results: Record<string, [number, number, number]>
	}[]
}

export function Microbenchmarks({ machine }: { machine: string }) {
	const [open, setOpen] = useState(false)
	return (
		<details onToggle={(e) => setOpen(e.currentTarget.open)}>
			<summary>Historical microbenchmarks</summary>
			{open && <ValidationHistory machine={machine} />}
		</details>
	)
}

function ValidationHistory({ machine }: { machine: string }) {
	const [feed, setFeed] = useState<MicroHistory | null>()
	const [selected, setSelected] = useState('')
	useEffect(() => {
		let current = true
		fetchJson('micro.json')
			.then((data: MicroHistory) => {
				if (data.version !== 1 || !Array.isArray(data.runs))
					throw Error('Invalid microbenchmark history')
				const names = Object.keys(data.runs[0]?.results ?? {})
				for (const run of data.runs) {
					if (
						!/^[a-f0-9]{40}$/.test(run.revision) ||
						!Number.isFinite(Date.parse(run.commitDate)) ||
						!names.length ||
						names.some((name) => {
							const trials = run.results[name]
							return (
								!Array.isArray(trials) ||
								trials.length !== 3 ||
								!trials.every((n) => Number.isFinite(n) && n > 0)
							)
						})
					)
						throw Error('Invalid microbenchmark measurements')
				}
				if (current) setFeed(data)
			})
			.catch(() => {
				if (current) setFeed(null)
			})
		return () => {
			current = false
		}
	}, [])
	if (!feed)
		return (
			<p role="status">
				{feed === null
					? 'Could not load microbenchmarks. Close and reopen to retry.'
					: 'Loading microbenchmarks…'}
			</p>
		)
	if (machine && machine !== feed.machineId)
		return <p>No microbenchmarks for this machine. Select All machines to see available results.</p>
	if (!feed.runs.length)
		return (
			<p role="status">
				{feed.checked
					? 'No successful measurements yet.'
					: 'Historical validation measurements are queued.'}
			</p>
		)
	const names = Object.keys(feed.runs[0].results)
	const name = selected || names[0]
	const rows = feed.runs
		.map((run) => {
			const trials = run.results[name]
			return { ...run, trials, median: [...trials].sort((a, b) => a - b)[1] }
		})
		.reverse()
	const peak = Math.max(...rows.map((row) => row.median))
	return (
		<>
			<div className="heading">
				<h3>Validation throughput</h3>
				<Menu
					name="Microbenchmark"
					value={name}
					items={names.map((n) => [n, n])}
					onChange={setSelected}
				/>
			</div>
			<p>
				{feed.machine} · {feed.machineId.slice(0, 8)} · Node {feed.node} · {feed.checked} of{' '}
				{feed.total} revisions checked{feed.failed > 0 && ' · ' + feed.failed + ' failed'}
			</p>
			<p>
				Each bar shows the median operations per second across three processes after warm-up. Higher
				is better. This history covers all dates and skips revisions with unchanged validation code
				and dependencies.
			</p>
			<Table
				headers={['Commit', 'Operations per second', 'Trial 1', 'Trial 2', 'Trial 3']}
				rows={rows.map((r) => ({
					key: r.revision,
					cells: [
						<a key="commit" href={'https://github.com/tldraw/tldraw/commit/' + r.revision}>
							{r.commitDate.slice(0, 10)} · {r.revision.slice(0, 8)} ↗
							{r.unchangedThrough && ' · unchanged through ' + r.unchangedThrough.slice(0, 10)}
						</a>,
						<div key="rate" className="track" style={{ minWidth: 190 }}>
							<b style={{ width: (r.median / peak) * 60 + '%', background: 'var(--closed)' }} />
							{fmt(r.median)}
						</div>,
						...r.trials.map(fmt),
					],
				}))}
			/>
		</>
	)
}
