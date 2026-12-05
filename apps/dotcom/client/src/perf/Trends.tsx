import { useState, type MouseEvent } from 'react'
import {
	caseKey,
	metrics,
	workloads,
	type Metric,
	type Run,
	type Workload,
} from '../../../../../internal/shared/perf'
import { change, chartDate, fmt } from './data'

const scenarios = Object.keys(workloads) as Workload[]
const left = 54,
	right = 424
const day = 86400000
function tick(time: number, span: number) {
	const iso = new Date(time).toISOString()
	if (span < day) return iso.slice(11, 16)
	return new Date(time).toLocaleDateString('en-US', {
		month: 'short',
		day: 'numeric',
		timeZone: 'UTC',
		year: span > 300 * day ? '2-digit' : undefined,
	})
}

export function Trends({
	runs,
	active,
	metric,
	size,
	budget,
	label,
	onSelect,
}: {
	runs: Run[]
	active: Run
	metric: Metric
	size: number
	budget: number
	label(r: Run): string
	onSelect(id: string): void
}) {
	const [hover, setHover] = useState<Run | null>(null)
	const ordered = [...runs].reverse()
	const current = hover && ordered.includes(hover) ? hover : active
	const index = ordered.indexOf(current)
	const start = Date.parse(chartDate(ordered[0]))
	const span = Date.parse(chartDate(ordered[ordered.length - 1])) - start
	const x = (r: Run) =>
		span ? left + ((right - left) * (Date.parse(chartDate(r)) - start)) / span : (left + right) / 2
	const byMachine = new Map<string, Run[]>()
	for (const r of ordered) {
		const key = r.machineId ?? r.id
		if (!byMachine.has(key)) byMachine.set(key, [])
		byMachine.get(key)!.push(r)
	}
	const baseline = byMachine.get(current.machineId ?? current.id)![0]
	function nearest(e: MouseEvent<SVGSVGElement>) {
		const box = e.currentTarget.getBoundingClientRect()
		const at = ((e.clientX - box.left) * 448) / box.width
		return ordered.reduce((best, r) => (Math.abs(x(r) - at) < Math.abs(x(best) - at) ? r : best))
	}
	const direction =
		metric === 'updates' ? '' : metric === 'fps' ? 'Higher is better.' : 'Lower is better.'
	const ticks = !span ? [0.5] : span >= day && span < 2 * day ? [0, 1] : [0, 0.5, 1]
	return (
		<>
			<div className="trend-summary">
				<strong aria-live="polite">{label(current)}</strong>
				<span>
					{runs.length === 1
						? 'One run in this range. The next run will add the first trend line.'
						: runs.length + ' runs · Select a point to inspect that run below.'}
				</span>
			</div>
			<p className="trend-note">
				{direction}{' '}
				{!current.machineId
					? 'Only the CPU model is known, so this run has no machine baseline.'
					: current !== baseline
						? 'Changes since ' + label(baseline) + ' on this machine.'
						: 'Showing the first measurement for this machine in the selected range.'}
			</p>
			<div id="charts">
				{scenarios.map((s) => {
					const value = (r: Run, open: boolean) => r.results[caseKey(s, size, open)][metric]
					const peak = Math.max(
						1,
						budget,
						...ordered.flatMap((r) => [value(r, false), value(r, true)])
					)
					const step = 10 ** Math.floor(Math.log10(peak / 4))
					const max = 4 * step * [1, 2, 2.5, 5, 10].find((v) => 4 * step * v >= peak)!
					const y = (v: number) => 144 - (130 * v) / max
					return (
						<article key={s}>
							<h3>{workloads[s]}</h3>
							<div className="readings">
								{[false, true].map((open) => (
									<div key={String(open)}>
										<span>{open ? 'Open' : 'Closed'}</span>{' '}
										<strong>{fmt(value(current, open))}</strong>
										{runs.length > 1 && current.machineId && (
											<span className="delta">
												{current === baseline
													? 'Baseline'
													: change(value(current, open), value(baseline, open), metric)}
											</span>
										)}
									</div>
								))}
							</div>
							<svg
								viewBox="0 0 448 178"
								tabIndex={0}
								role="slider"
								aria-label={workloads[s] + ' · ' + metrics[metric]}
								aria-valuemin={1}
								aria-valuemax={ordered.length}
								aria-valuenow={index + 1}
								aria-valuetext={
									label(current) +
									', closed ' +
									fmt(value(current, false)) +
									', open ' +
									fmt(value(current, true))
								}
								onPointerMove={(e) => setHover(nearest(e))}
								onPointerLeave={() => setHover(null)}
								onBlur={() => setHover(null)}
								onClick={(e) => {
									onSelect(nearest(e).id)
									setHover(null)
								}}
								onKeyDown={(e) => {
									if (e.key === 'Enter' || e.key === ' ') {
										e.preventDefault()
										onSelect(current.id)
										setHover(null)
										return
									}
									const next: Record<string, number> = {
										ArrowLeft: index - 1,
										ArrowDown: index - 1,
										ArrowRight: index + 1,
										ArrowUp: index + 1,
										Home: 0,
										End: ordered.length - 1,
									}
									if (Object.hasOwn(next, e.key)) {
										e.preventDefault()
										setHover(ordered[Math.max(0, Math.min(ordered.length - 1, next[e.key]))])
									}
								}}
							>
								{[0, 1, 2, 3, 4].map((i) => (
									<g key={i}>
										<path
											d={'M' + left + ' ' + y((max * i) / 4) + 'H' + right}
											stroke="var(--tl-color-divider)"
										/>
										<text x={left - 10} y={y((max * i) / 4) + 4} textAnchor="end">
											{fmt((max * i) / 4)}
										</text>
									</g>
								))}
								{budget > 0 && (
									<path
										d={'M' + left + ' ' + y(budget) + 'H' + right}
										stroke="var(--tl-color-text-3)"
										strokeDasharray="4 4"
									/>
								)}
								<path
									d={'M' + x(current) + ' 9V148'}
									stroke="var(--tl-color-text-3)"
									opacity=".5"
								/>
								{Array.from(byMachine, ([key, series]) => (
									<g key={key} opacity={key === (current.machineId ?? current.id) ? 1 : 0.45}>
										{[false, true].map((open) => (
											<g key={String(open)} color={open ? 'var(--open)' : 'var(--closed)'}>
												{series.length > 1 && (
													<polyline
														fill="none"
														stroke="currentColor"
														strokeWidth="2.5"
														strokeDasharray={open ? '5 4' : undefined}
														points={series.map((r) => x(r) + ',' + y(value(r, open))).join(' ')}
													/>
												)}
												{series.map((r) => (
													<circle
														key={r.id}
														cx={x(r)}
														cy={y(value(r, open))}
														r={(r === current ? 6 : series.length > 60 ? 2 : 4) * (open ? 0.62 : 1)}
														fill="currentColor"
														stroke="var(--tl-color-panel-contrast)"
														strokeWidth={r === current ? 1 : 0}
													/>
												))}
											</g>
										))}
									</g>
								))}
								{ticks.map((t) => (
									<text
										key={t}
										x={left + t * (right - left)}
										y="167"
										textAnchor={t === 0 ? 'start' : t === 1 ? 'end' : 'middle'}
									>
										{tick(start + t * span, span)}
									</text>
								))}
							</svg>
						</article>
					)
				})}
			</div>
		</>
	)
}
