import { useEffect, useState, type ReactNode } from 'react'
import {
	caseKey,
	metrics,
	sizes,
	type Details,
	type Run,
	type Workload,
	parseDetails,
} from '../../../../../internal/shared/perf'
import { canvasMetrics, direction, fmt, fetchJson, change } from './data'
import { Trends } from './Trends'

// Each table lists every stat for one interaction and board size.
function casesFor(scenario: Workload, size: number) {
	return canvasMetrics.flatMap((metric) =>
		[false, true].map((open) => ({
			id: metric + '-' + open,
			key: caseKey(scenario, size, open),
			metric,
			labels: [metrics[metric], open ? 'Open' : 'Closed'],
		}))
	)
}

export function Charts(props: {
	runs: Run[]
	active: Run
	scenario: Workload
	historyView: boolean
	size: number
	label(r: Run): string
	onSelect(id: string): void
}) {
	const { active, scenario, historyView } = props
	return (
		<>
			<div className="legend">
				<span>Minimap closed</span>
				<span>Minimap open</span>
				<span>{fmt(active.budget)} ms idle interval</span>
			</div>
			{historyView ? (
				<Trends {...props} />
			) : (
				<div id="charts">
					{canvasMetrics.map((metric) => {
						const budget = ['p50', 'p95', 'p99'].includes(metric) ? active.budget : 0
						const value = (size: number, open: boolean) =>
							active.results[caseKey(scenario, size, open)][metric]
						const max = Math.max(
							1,
							budget,
							...sizes.flatMap((n) => [value(n, false), value(n, true)])
						)
						return (
							<article key={metric}>
								<h3>
									{metrics[metric]} <small>{direction(metric)}</small>
								</h3>
								<BoardSizes max={max} budget={budget} value={value} />
							</article>
						)
					})}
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
	value(size: number, open: boolean): number
}) {
	return (
		<div className="bars">
			{sizes.map((n) => (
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
										width: (value(n, open) / max) * 100 + '%',
										background: open ? 'var(--open)' : 'var(--closed)',
									}}
								/>
								<span>
									<span className="sr-only">{open ? 'Open' : 'Closed'} </span>
									{fmt(value(n, open))}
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

const canvasHeaders = ['Stat', 'Minimap']
export function Table({
	headers,
	rows,
}: {
	headers: string[]
	rows: { key: string; cells: ReactNode[] }[]
}) {
	return (
		<div className="scroll">
			<table>
				<thead>
					<tr>
						{headers.map((h) => (
							<th key={h}>{h}</th>
						))}
					</tr>
				</thead>
				<tbody>
					{rows.map(({ key, cells }) => (
						<tr key={key}>
							{cells.map((v, j) => (
								<td key={j}>{v}</td>
							))}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	)
}

function Samples({ active, scenario, size }: { active: Run; scenario: Workload; size: number }) {
	const [samples, setSamples] = useState<Details | null>()
	useEffect(() => {
		let current = true
		fetchJson('runs/' + active.id + '.json')
			.then((data) => parseDetails(data, active.repetitions))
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
			headers={[
				...canvasHeaders,
				...Array.from({ length: active.repetitions }, (_, i) => 'Run ' + (i + 1)),
			]}
			rows={casesFor(scenario, size).map(({ id, key, metric, labels }) => ({
				key: id,
				cells: [...labels, ...samples[key].map((v) => fmt(v[metric]))],
			}))}
		/>
	)
}

export function Measurements({
	active,
	other,
	scenario,
	size,
}: {
	active: Run
	other?: Run
	scenario: Workload
	size: number
}) {
	const [expanded, setExpanded] = useState(false)
	return (
		<>
			<Table
				headers={[...canvasHeaders, ...(other ? ['Reference', 'Selected', 'Change'] : ['Median'])]}
				rows={casesFor(scenario, size).map(({ id, key, metric, labels }) => {
					const v = active.results[key][metric]
					if (!other) return { key: id, cells: [...labels, fmt(v)] }
					const prev = other.results[key][metric]
					return { key: id, cells: [...labels, fmt(prev), fmt(v), change(v, prev, metric)] }
				})}
			/>
			<details onToggle={(e) => setExpanded(e.currentTarget.open)}>
				<summary>Individual measurements</summary>
				{expanded && <Samples key={active.id} active={active} scenario={scenario} size={size} />}
			</details>
		</>
	)
}
