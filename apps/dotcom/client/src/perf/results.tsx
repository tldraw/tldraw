import type { ReactNode } from 'react'
import {
	caseKey,
	metrics,
	sizes,
	type Metric,
	type Run,
	type Workload,
} from '../../../../../internal/shared/perf'
import { canvasMetrics, canvasValue, fmt, change } from './data'
import { Trends, type HistoryProps, type TrendGroup } from './Trends'

export function Charts(
	props: HistoryProps<Run> & {
		scenario: Workload
		historyView: boolean
		size: number
	}
) {
	const { active, scenario, historyView, size } = props
	if (historyView) {
		const groups = canvasMetrics.map((metric): TrendGroup<Run> => {
			const frameTime = ['p50', 'p95', 'p99'].includes(metric)
			const budget = frameTime ? active.budget : undefined
			return {
				name: metrics[metric],
				unit: '',
				budget,
				sharedScale: frameTime ? 'frame' : metric,
				format: (value) => canvasValue(value, metric),
				formatTick: fmt,
				axis(values) {
					const peak = Math.max(1, budget ?? 0, ...values)
					const step = 10 ** Math.floor(Math.log10(peak / 4))
					const max = 4 * step * [1, 2, 2.5, 5, 10].find((v) => 4 * step * v >= peak)!
					return {
						ticks: [0, 1, 2, 3, 4].map((i) => (max * i) / 4),
						y: (v) => 144 - (130 * v) / max,
						logarithmic: false,
					}
				},
				lines: [false, true].map((open) => {
					const key = caseKey(scenario, size, open)
					const value = (run: Run) => run.results[key]?.[metric]
					return {
						key: metric + '-' + key,
						label: open ? 'Open' : 'Closed',
						color: open ? 1 : 2,
						value,
						change(run, reference) {
							const v = value(run)
							const prev = value(reference)
							if (prev === undefined || v === undefined) return { short: '—', full: '—' }
							const full = change(v, prev, metric)
							const short =
								metric === 'missedPct' || !prev
									? full
									: (v > prev ? '+' : '') + fmt(((v - prev) / prev) * 100) + '%'
							return { short, full }
						},
					}
				}),
			}
		})
		return <Trends key={scenario + size} {...props} groups={groups} />
	}
	return (
		<>
			<div className="legend">
				<span>Minimap closed</span>
				<span>Minimap open</span>
				<span>{fmt(active.budget)} ms idle interval</span>
			</div>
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
							<h3>{metrics[metric]}</h3>
							<BoardSizes metric={metric} max={max} budget={budget} value={value} />
						</article>
					)
				})}
			</div>
		</>
	)
}

function BoardSizes({
	metric,
	max,
	budget,
	value,
}: {
	metric: Metric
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
									{canvasValue(value(n, open), metric)}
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
