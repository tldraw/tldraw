import { useEffect, useState } from 'react'
import {
	caseKey,
	metrics,
	sizes,
	workloads,
	type Details,
	type Metric,
	type Run,
	type Workload,
} from '../../../../../internal/shared/perf'
import { fmt, fetchJson, change } from './data'
import { Trends } from './Trends'

const scenarios = Object.keys(workloads) as Workload[]
const cases = scenarios.flatMap((s) =>
	sizes.flatMap((n) =>
		[false, true].map((open) => ({
			key: caseKey(s, n, open),
			labels: [workloads[s], fmt(n), open ? 'Open' : 'Closed'],
		}))
	)
)
export function Charts(props: {
	runs: Run[]
	active: Run
	metric: Metric
	historyView: boolean
	size: number
	label(r: Run): string
	onSelect(id: string): void
}) {
	const { active, metric, historyView } = props
	const budget = ['p50', 'p95', 'p99'].includes(metric) ? active.budget : 0
	const max = Math.max(1, budget, ...Object.values(active.results).map((v) => v[metric]))
	return (
		<>
			<div className="legend">
				<span>Minimap closed</span>
				<span>Minimap open</span>
				{budget > 0 && <span>{fmt(budget)} ms idle interval</span>}
			</div>
			{historyView ? (
				<Trends {...props} budget={budget} />
			) : (
				<div id="charts">
					{scenarios.map((s) => (
						<article key={s}>
							<h3>{workloads[s]}</h3>
							<BoardSizes
								max={max}
								budget={budget}
								value={(i, open) => active.results[caseKey(s, sizes[i], open)][metric]}
							/>
						</article>
					))}
				</div>
			)}
		</>
	)
}
function BoardSizes({
	max,
	budget,
	value,
}: {
	max: number
	budget: number
	value(i: number, open: boolean): number
}) {
	return (
		<div className="bars">
			{sizes.map((n, i) => (
				<div className="pair" key={n}>
					<span>
						{fmt(n)}
						<span className="sr-only"> shapes</span>
					</span>
					<div className="tracks">
						{budget > 0 && <i style={{ left: (budget / max) * 100 + '%' }} />}
						{[false, true].map((open) => (
							<div className="track" key={String(open)}>
								<b
									style={{
										width: (value(i, open) / max) * 100 + '%',
										background: open ? 'var(--open)' : 'var(--closed)',
									}}
								/>
								<span>
									<span className="sr-only">{open ? 'Open' : 'Closed'} </span>
									{fmt(value(i, open))}
								</span>
							</div>
						))}
					</div>
				</div>
			))}
			<small>Shapes</small>
		</div>
	)
}

function Table({ headers, rows }: { headers: string[]; rows: string[][] }) {
	return (
		<div className="scroll">
			<table>
				<thead>
					<tr>
						{['Interaction', 'Shapes', 'Minimap', ...headers].map((h) => (
							<th key={h}>{h}</th>
						))}
					</tr>
				</thead>
				<tbody>
					{rows.map((row, i) => (
						<tr key={cases[i].key}>
							{row.map((v, j) => (
								<td key={j}>{v}</td>
							))}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	)
}
const cache = new Map<string, Promise<Details>>()
function Samples({ active, metric }: { active: Run; metric: Metric }) {
	const [samples, setSamples] = useState<Details | null>()
	useEffect(() => {
		let current = true
		if (!cache.has(active.id))
			cache.set(
				active.id,
				fetchJson('runs/' + active.id + '.json')
					.then((data) => {
						for (const { key } of cases) {
							const values = data[key]
							if (
								!Array.isArray(values) ||
								values.length !== active.repetitions ||
								values.some((v) => !Object.keys(metrics).every((k) => Number.isFinite(v[k])))
							)
								throw Error('Invalid samples')
						}
						return data
					})
					.catch((error) => {
						cache.delete(active.id)
						throw error
					})
			)
		cache
			.get(active.id)!
			.then((data) => {
				if (current) setSamples(data)
			})
			.catch(() => {
				if (current) setSamples(null)
			})
		return () => {
			current = false
		}
	}, [active])
	if (!samples)
		return (
			<p role="status">
				{samples === null
					? 'Could not load measurements. Close and reopen to retry.'
					: 'Loading measurements…'}
			</p>
		)
	return (
		<Table
			headers={Array.from({ length: active.repetitions }, (_, i) => 'Run ' + (i + 1))}
			rows={cases.map(({ key, labels }) => [...labels, ...samples[key].map((v) => fmt(v[metric]))])}
		/>
	)
}
export function Measurements({
	active,
	other,
	metric,
}: {
	active: Run
	other?: Run
	metric: Metric
}) {
	const [expanded, setExpanded] = useState(false)
	return (
		<>
			<Table
				headers={other ? ['Reference', 'Selected', 'Change'] : [metrics[metric]]}
				rows={cases.map(({ key, labels }) => {
					const v = active.results[key][metric]
					if (!other) return [...labels, fmt(v)]
					const prev = other.results[key][metric]
					return [...labels, fmt(prev), fmt(v), change(v, prev, metric)]
				})}
			/>
			<details onToggle={(e) => setExpanded(e.currentTarget.open)}>
				<summary>Individual measurements</summary>
				{expanded && <Samples key={active.id} {...{ active, metric }} />}
			</details>
		</>
	)
}
