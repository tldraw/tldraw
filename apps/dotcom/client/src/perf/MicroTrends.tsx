import { useState, type MouseEvent } from 'react'
import type { MicroMetric, MicroRun as Run } from '../../../../../internal/shared/perf'
import { chartDate } from './data'
import { formatValue, microChange, reading, sizeLabel, type Chart } from './micro-data'

const left = 54,
	right = 424
const day = 86400000
function tick(time: number, span: number) {
	const iso = new Date(time).toISOString()
	if (span < day) return iso.slice(11, span < 120000 ? 19 : 16)
	return new Date(time).toLocaleDateString('en-US', {
		month: 'short',
		day: 'numeric',
		timeZone: 'UTC',
		year: span > 300 * day ? 'numeric' : undefined,
	})
}

export function MicroTrends({
	runs,
	active,
	other,
	measure,
	charts,
	title,
	label,
	onSelect,
}: {
	runs: Run[]
	active: Run
	other?: Run
	measure: MicroMetric
	charts: Chart[]
	title: string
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
	function nearest(e: MouseEvent<SVGSVGElement>) {
		const box = e.currentTarget.getBoundingClientRect()
		const at = ((e.clientX - box.left) * 448) / box.width
		return ordered.reduce((best, r) => (Math.abs(x(r) - at) < Math.abs(x(best) - at) ? r : best))
	}
	const ticks = !span
		? [0.5]
		: ordered.length === 2 || (span >= day && span < 2 * day)
			? [0, 1]
			: [0, 0.5, 1]
	return (
		<div className="micro">
			<div className="trend-summary">
				<span>
					{runs.length === 1
						? '1 run in this range'
						: runs.length + ' runs · Select a point to inspect that run'}
				</span>
			</div>
			<div id="charts">
				{charts.map((chart) => {
					const format = (n: number | undefined) => formatValue(n, chart)
					const value = (r: Run, key: string) => reading(r, key, measure)
					const values = ordered.flatMap((r) => chart.lines.map(({ key }) => value(r, key) ?? 0))
					const low = Math.min(0, ...values) / chart.scale
					const high = Math.max(0, ...values) / chart.scale
					const step = 10 ** Math.floor(Math.log10((high - low || 1) / 4))
					const interval =
						step * [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((v) => 4 * step * v >= high - low)!
					const min = Math.floor(low / interval) * interval
					const count = Math.max(1, Math.ceil((high - min) / interval))
					const y = (v: number) => 144 - (130 * (v / chart.scale - min)) / (interval * count)
					const ticksY = Array.from(
						{ length: count + 1 },
						(_, i) => (min + i * interval) * chart.scale
					)

					return (
						<article key={chart.name}>
							<div className="chart-heading">
								<h3>
									{chart.name}
									{chart.unit && ' (' + chart.unit + ')'}
								</h3>
								<time dateTime={chartDate(current)} title={label(current)}>
									{chartDate(current).slice(0, 10)} · {chartDate(current).slice(11, 19)} UTC
								</time>
							</div>
							<svg
								viewBox="0 0 448 178"
								tabIndex={0}
								role="slider"
								aria-label={chart.name + ' · ' + title}
								aria-valuemin={1}
								aria-valuemax={ordered.length}
								aria-valuenow={index + 1}
								aria-valuetext={[
									label(current),
									chart.unit,
									...chart.lines.map(
										({ key, size, noun }) =>
											(size ? sizeLabel(size, noun) + ', ' : '') + format(value(current, key))
									),
								].join('. ')}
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
								{ticksY.map((v, i) => (
									<g key={i}>
										<path
											d={'M' + left + ' ' + y(v) + 'H' + right}
											stroke="var(--tl-color-divider)"
										/>
										<text x={left - 10} y={y(v) + 4} textAnchor="end">
											{format(Math.abs(v) < interval * chart.scale * 1e-9 ? 0 : v)}
										</text>
									</g>
								))}
								<path
									d={'M' + x(current) + ' 9V148'}
									stroke="var(--tl-color-text-3)"
									opacity=".5"
								/>
								{Array.from(byMachine, ([key, series]) => (
									<g key={key} opacity={key === (current.machineId ?? current.id) ? 1 : 0.45}>
										{chart.lines.map((line) => {
											const points = series.flatMap((r) => {
												const v = value(r, line.key)
												return v === undefined ? [] : [{ r, y: y(v) }]
											})
											return (
												<g key={line.key} data-series={line.color}>
													{points.length > 1 && (
														<polyline
															fill="none"
															stroke="var(--series)"
															strokeWidth="2.5"
															points={points.map(({ r, y }) => x(r) + ',' + y).join(' ')}
														/>
													)}
													{points.map(({ r, y }) => (
														<circle
															key={r.id}
															cx={x(r)}
															cy={y}
															r={r === current || r === other ? 5 : series.length > 60 ? 2 : 3}
															fill={
																r === other ? 'var(--tl-color-panel-contrast)' : 'var(--series)'
															}
															stroke={
																r === other ? 'var(--series)' : 'var(--tl-color-panel-contrast)'
															}
															strokeWidth={r === other ? 2 : r === current ? 1.5 : 0}
														/>
													))}
												</g>
											)
										})}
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
							<div className="readings" data-comparison={!!other}>
								<div className="reading-head">
									<span>{chart.lines.some((l) => l.size) ? 'Size' : 'Unit'}</span>
									{other && <span>Reference</span>}
									<span>{current === active ? 'Selected' : 'Preview'}</span>
									{other && <span>Change</span>}
								</div>
								{chart.lines.map(({ key, size, noun, color }) => (
									<div key={key} data-series={color}>
										<span>{size ? sizeLabel(size, noun) : chart.unit}</span>
										{other && <span>{format(value(other, key))}</span>}
										<strong>{format(value(current, key))}</strong>
										{other && <span>{microChange(current, other, key, measure, chart).short}</span>}
									</div>
								))}
							</div>
						</article>
					)
				})}
			</div>
		</div>
	)
}
