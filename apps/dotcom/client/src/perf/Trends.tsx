import { useMemo, useState, type KeyboardEvent, type MouseEvent } from 'react'
import type { BenchmarkRun } from '../../../../../internal/shared/perf'
import { TlaIcon } from '../tla/components/TlaIcon/TlaIcon'
import { Menu, Popup } from './controls'
import { chartDate, fmt, sameEnvironment, sparkScale } from './data'
import { DateAxis, Trace, TrendDetail } from './TrendDetail'
import { useTrendAxis } from './useTrendAxis'

export interface HistoryProps<T extends BenchmarkRun> {
	timeline: T[]
	runs: T[]
	active: T
	other?: T
	label(run: T): string
	choices: [string, string][]
	onCompare(id: string): void
	onSelect(id: string): void
}

export interface TrendLine<T> {
	key: string
	label: string
	color: number
	value(run: T): number | undefined
	mad?(run: T): number | undefined
	change(run: T, reference: T): { short: string; full: string }
}

export interface TrendGroup<T> {
	name: string
	unit: string
	hint?: string
	budget?: number
	sharedScale?: string
	lines: TrendLine<T>[]
	format(value: number): string
	formatTick?(value: number): string
	axis(values: number[]): { ticks: number[]; y(value: number): number; logarithmic: boolean }
}

function runLabel(run: BenchmarkRun, showTime: boolean) {
	const date = new Date(chartDate(run)).toLocaleDateString('en-US', {
		month: 'short',
		day: 'numeric',
		year: 'numeric',
		timeZone: 'UTC',
	})
	return showTime ? date + ' · ' + chartDate(run).slice(11, 19) + ' UTC' : date
}

function prepareRows<T extends BenchmarkRun>(groups: TrendGroup<T>[], ordered: T[]) {
	const domains = new Map<string, number[]>()
	const rows = groups.map((group) => ({
		group,
		lines: group.lines.map((line) => {
			const key = group.sharedScale ?? line.key
			const domain = domains.get(key) ?? []
			domains.set(key, domain)
			if (group.budget !== undefined) domain.push(group.budget)
			const samples: T[] = []
			const machines = new Map<string, T[][]>()
			for (const run of ordered) {
				const v = line.value(run)
				if (v === undefined) continue
				const mad = line.mad?.(run) ?? 0
				domain.push(v - mad, v + mad)
				samples.push(run)
				const id = run.machineId ?? run.id
				const segments = machines.get(id) ?? []
				const last = segments.at(-1)
				// A browser or refresh-rate change can look like a sudden regression.
				if (!last || !sameEnvironment(last[0], run)) segments.push([run])
				else last.push(run)
				machines.set(id, segments)
			}
			return { line, samples, segments: Array.from(machines.values()).flat(), key }
		}),
	}))
	const scales = new Map(Array.from(domains, ([key, values]) => [key, sparkScale(values)]))
	return rows.map(({ group, lines }) => ({
		group,
		lines: lines.map(({ key, ...row }) => ({ ...row, y: scales.get(key)! })),
	}))
}

export interface TrendRow<T> {
	line: TrendLine<T>
	samples: T[]
	segments: T[][]
	y(value: number): number
}

export function Trends<T extends BenchmarkRun>(
	props: HistoryProps<T> & { groups: TrendGroup<T>[] }
) {
	const { timeline, active, other, label, choices, onCompare, onSelect, groups } = props
	const [hover, setHover] = useState<T | null>(null)
	const [detailRow, setDetailRow] = useState<{
		key: string
		trigger: HTMLButtonElement | SVGSVGElement
	}>()
	const ordered = useMemo(() => [...timeline].reverse(), [timeline])
	const current = hover && ordered.includes(hover) ? hover : active
	const sameDay = !!other && chartDate(active).slice(0, 10) === chartDate(other).slice(0, 10)
	const axis = useTrendAxis(ordered, 'overview')
	const detailAxis = useTrendAxis(ordered, 'detail')
	const rows = useMemo(() => prepareRows(groups, ordered), [groups, ordered])
	const canvas = 'budget' in active
	// The run picker may contain years of entries. Scrubbing only changes the preview.
	const referenceMenu = useMemo(() => {
		const first = ordered.find((r) => sameEnvironment(active, r))
		const references: [string, string][] = [['', 'No comparison']]
		if (first && chartDate(first) < chartDate(active)) {
			references.push(['start', 'Start of range · ' + runLabel(first, false)])
		}
		references.push(...choices.filter(([id]) => id !== active.id))
		return (
			<Menu
				name="Compare with"
				value={other?.id ?? ''}
				label={other ? runLabel(other, sameDay) : 'Choose run'}
				items={references}
				onChange={(id) => onCompare(id === 'start' && first ? first.id : id)}
			/>
		)
	}, [active, choices, onCompare, ordered, other, sameDay])

	function interaction(group: TrendGroup<T>, row: TrendRow<T>, mode: 'overview' | 'detail') {
		const detail = mode === 'detail'
		const plot = detail ? detailAxis : axis
		const lines = detail ? group.lines : [row.line]
		const samples = detail
			? ordered.filter((run) => lines.some((line) => line.value(run) !== undefined))
			: row.samples
		if (!samples.length) return {}
		const nearest = (position: number) =>
			samples.reduce((best, r) =>
				Math.abs(plot.x(r) - position) < Math.abs(plot.x(best) - position) ? r : best
			)
		const at = (e: MouseEvent<SVGSVGElement>) => {
			const box = e.currentTarget.getBoundingClientRect()
			return nearest(((e.clientX - box.left) * plot.width) / box.width)
		}
		const run = samples.includes(current) ? current : nearest(plot.x(current))
		const index = samples.indexOf(run)
		function select(r: T, trigger: SVGSVGElement) {
			if (!detail) setDetailRow({ key: row.line.key, trigger })
			setHover(null)
			onSelect(r.id)
		}
		return {
			role: 'slider',
			tabIndex: 0,
			'aria-label': detail
				? group.name
				: [group.name, row.line.label, group.unit].filter(Boolean).join(' · '),
			'aria-valuemin': 1,
			'aria-valuemax': samples.length,
			'aria-valuenow': index + 1,
			'aria-valuetext': [
				label(run),
				...lines.map((line) => {
					const v = line.value(run)
					return [line.label, v === undefined ? 'Unmeasured' : group.format(v), group.unit]
						.filter(Boolean)
						.join(' ')
				}),
			].join(', '),
			onPointerMove: (e: MouseEvent<SVGSVGElement>) => setHover(at(e)),
			onPointerLeave: () => setHover(null),
			onBlur: () => setHover(null),
			onClick: (e: MouseEvent<SVGSVGElement>) => select(at(e), e.currentTarget),
			onKeyDown: (e: KeyboardEvent<SVGSVGElement>) => {
				if (e.key === 'Enter' || e.key === ' ') {
					e.preventDefault()
					select(run, e.currentTarget)
					return
				}
				const next: Record<string, number> = {
					ArrowLeft: index - 1,
					ArrowDown: index - 1,
					ArrowRight: index + 1,
					ArrowUp: index + 1,
					Home: 0,
					End: samples.length - 1,
				}
				if (Object.hasOwn(next, e.key)) {
					e.preventDefault()
					setHover(samples[Math.max(0, Math.min(samples.length - 1, next[e.key]))])
				}
			},
		}
	}
	return (
		<div className="history" data-comparison={!!other}>
			<div className="history-header">
				<div className="trend-summary">
					<div className="run-comparison">
						<div className="reference-run" title={other && label(other)}>
							<span>Reference</span>
							{referenceMenu}
						</div>
						<div className="current-run">
							<span>{current === active ? 'Selected' : 'Preview'}</span>
							<time dateTime={chartDate(current)} title={label(current)}>
								{runLabel(current, sameDay || current !== active)}
							</time>
						</div>
					</div>
					<div className="chart-guide">
						{timeline.length} {timeline.length === 1 ? 'run' : 'runs'}
						<Popup
							title="Reading the charts"
							trigger={
								<button aria-label="Reading the charts" title="Reading the charts">
									<TlaIcon icon="info" />
								</button>
							}
						>
							<p>
								Hover to preview a run across all rows. Click a point or use the arrow keys and
								Enter to inspect it. Select a row label to open its chart without changing the run.
							</p>
							<p>
								The hollow circle marks the reference. The filled circle marks the selected run or
								preview. A dash means the case was not measured.
							</p>
							<p>
								Choose Start of range to compare with the first matching run in view. Historical
								builds use commit dates. Lines connect measurements from matching environments.
							</p>
							{canvas ? (
								<p>
									Open and closed refer to the minimap. Both rows of a metric share a scale, as do
									all three frame time metrics. The dashed line marks the selected run’s idle
									interval ({fmt(active.budget)} ms).
								</p>
							) : (
								<p>
									Each size has its own scale in the overview. Shading shows one median absolute
									deviation either side of the median. ≈ marks possible measurement noise. On log
									charts, equal steps show equal ratios.
								</p>
							)}
						</Popup>
					</div>
				</div>
				<div className="history-row column-head">
					<span>{canvas ? 'Metric · Minimap' : 'Operation · Input'}</span>
					<svg ref={axis.measurePlot} height="24" aria-hidden="true">
						<DateAxis axis={axis} y={16} />
					</svg>
					{other && <span className="ref-value">Reference</span>}
					<span>{current === active ? 'Selected' : 'Preview'}</span>
					{other && <span>Change</span>}
				</div>
			</div>
			{rows.map(({ group, lines }) => {
				const focus = lines.find(({ line }) => line.key === detailRow?.key)
				return (
					<div className="history-group" key={group.name}>
						{lines.map((row, i) => {
							const { line, samples, y } = row
							const name = [group.name, line.label, group.unit].filter(Boolean).join(' · ')
							const format = (r: T) => {
								const v = line.value(r)
								return v === undefined ? '—' : group.format(v)
							}
							return (
								<div className="history-row" key={line.key}>
									<button
										className="series-name"
										aria-haspopup="dialog"
										aria-label={name}
										onClick={(e) => setDetailRow({ key: line.key, trigger: e.currentTarget })}
									>
										<TlaIcon className="trend-toggle" icon="chevron-right" />
										<span>{i === 0 && group.name}</span>
										<span>{[line.label, group.unit].filter(Boolean).join(' · ')}</span>
									</button>
									{samples.length ? (
										<svg height="32" {...interaction(group, row, 'overview')}>
											{group.budget !== undefined && (
												<path
													d={'M5 ' + y(group.budget) + 'H' + axis.right}
													stroke="var(--perf-muted)"
													strokeDasharray="3 3"
												/>
											)}
											<line
												x1={axis.x(current)}
												x2={axis.x(current)}
												y1="0"
												y2="32"
												stroke="var(--tl-color-divider)"
											/>
											<Trace row={row} current={current} other={other} x={axis.x} y={y} />
										</svg>
									) : (
										<span className="empty-trend">No runs in range</span>
									)}
									{other && <span className="ref-value">{format(other)}</span>}
									<strong>{format(current)}</strong>
									{other && <span>{line.change(current, other).short}</span>}
								</div>
							)
						})}
						{focus && detailRow && (
							<TrendDetail
								{...props}
								group={group}
								lines={lines}
								focus={focus}
								current={current}
								axis={detailAxis}
								interaction={interaction(group, focus, 'detail')}
								trigger={detailRow.trigger}
								onClose={() => {
									setHover(null)
									setDetailRow(undefined)
								}}
							/>
						)}
					</div>
				)
			})}
		</div>
	)
}
