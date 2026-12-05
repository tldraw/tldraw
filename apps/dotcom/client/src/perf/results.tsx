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
import { fmt, fetchJson } from './data'

const scenarios = Object.keys(workloads) as Workload[]
const cases = scenarios.flatMap((s) =>
	sizes.flatMap((n) =>
		[false, true].map((open) => ({
			key: caseKey(s, n, open),
			labels: [workloads[s], fmt(n), open ? 'Open' : 'Closed'],
		}))
	)
)
interface ChartProps {
	runs: Run[]
	active: Run
	metric: Metric
	historyView: boolean
	size: number
	label(r: Run): string
}
export function Charts(props: ChartProps) {
	const { runs, active, metric, historyView, size } = props
	const budget = ['p50', 'p95', 'p99'].includes(metric) ? active.budget : 0
	const points = historyView
		? [...runs].reverse().map((r) => ({ r, n: size }))
		: sizes.map((n) => ({ r: active, n }))
	const max = Math.max(
		1,
		budget,
		...points.flatMap(({ r, n }) =>
			scenarios.flatMap((s) => [false, true].map((open) => r.results[caseKey(s, n, open)][metric]))
		)
	)
	return (
		<>
			<div className="legend">
				<span>Minimap closed</span>
				<span>Minimap open</span>
				{budget > 0 && <span>{fmt(budget)} ms idle interval</span>}
			</div>
			<div id="charts">
				{scenarios.map((s) => {
					const value = (i: number, open: boolean) =>
						points[i].r.results[caseKey(s, points[i].n, open)][metric]
					return (
						<article key={s}>
							<h3>{workloads[s]}</h3>
							{historyView ? (
								<HistoryChart
									key={active.id + size + runs.length}
									runs={points.map((p) => p.r)}
									initial={points.findIndex((p) => p.r === active)}
									label={props.label}
									{...{ max, budget, value }}
									name={workloads[s] + ' · ' + metrics[metric]}
								/>
							) : (
								<BoardSizes max={max} budget={budget} value={value} />
							)}
						</article>
					)
				})}
			</div>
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

function HistoryChart({
	runs,
	initial,
	label,
	max,
	budget,
	value,
	name,
}: {
	runs: Run[]
	initial: number
	label: ChartProps['label']
	max: number
	budget: number
	value(i: number, open: boolean): number
	name: string
}) {
	const [cursor, setCursor] = useState(initial)
	const x = (i: number) => (runs.length === 1 ? 224 : 46 + (356 * i) / (runs.length - 1))
	const y = (n: number) => 148 - (132 * n) / max
	const inspect = (i: number) => setCursor(Math.max(0, Math.min(runs.length - 1, i)))
	return (
		<>
			<p aria-live="polite">
				{label(runs[cursor])}
				<br />
				Closed {fmt(value(cursor, false))} · Open {fmt(value(cursor, true))}
			</p>
			<svg
				viewBox="0 0 448 180"
				tabIndex={0}
				aria-label={name + ' — use arrow keys to inspect runs'}
				onPointerMove={(e) => {
					const box = e.currentTarget.getBoundingClientRect()
					inspect(
						Math.round(
							((((e.clientX - box.left) * 448) / box.width - 46) / 356) * (runs.length - 1)
						)
					)
				}}
				onPointerLeave={() => setCursor(initial)}
				onKeyDown={(e) => {
					if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
						e.preventDefault()
						inspect(cursor + (e.key === 'ArrowLeft' ? -1 : 1))
					}
				}}
			>
				{[0, max / 2, max].map((v) => (
					<g key={v}>
						<path d={'M42 ' + y(v) + 'H410'} stroke="var(--tl-color-divider)" />
						<text x="36" y={y(v) + 4} textAnchor="end">
							{fmt(v)}
						</text>
					</g>
				))}
				{budget > 0 && (
					<path d={'M42 ' + y(budget) + 'H410'} stroke="currentColor" strokeDasharray="4 4" />
				)}
				<path d={'M' + x(cursor) + ' 12V148'} stroke="var(--tl-color-text-3)" opacity=".45" />
				{[false, true].map((open) => (
					<g key={String(open)} color={open ? 'var(--open)' : 'var(--closed)'}>
						<polyline
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
							strokeDasharray={open ? '4 3' : undefined}
							points={runs.map((_, i) => x(i) + ',' + y(value(i, open))).join(' ')}
						/>
						{runs.map((r, i) => (
							<circle
								key={r.id}
								cx={x(i)}
								cy={y(value(i, open))}
								r={open ? 2.5 : 4.5}
								fill="currentColor"
							/>
						))}
					</g>
				))}
				{runs.map((r, i) =>
					i === 0 || i === runs.length - 1 ? (
						<text key={r.id} x={x(i)} y="171" textAnchor="middle">
							{r.date.slice(0, 10)}
						</text>
					) : null
				)}
			</svg>
		</>
	)
}

function change(v: number, prev: number, m: Metric) {
	const delta = v - prev
	return (
		(delta > 0 ? '+' : '') +
		fmt(delta) +
		(m === 'missedPct' ? ' pp' : prev ? ' (' + fmt((delta / prev) * 100) + '%)' : '')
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
