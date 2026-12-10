import { useMemo, useState } from 'react'
import type { BenchmarkRun } from '../../../../../internal/shared/perf'
import { Menu } from './controls'
import { chartDate, sameEnvironment, sparkScale } from './data'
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
	const { timeline, active, other, label, choices, onCompare, groups } = props
	const [detailRow, setDetailRow] = useState<{
		key: string
		trigger: HTMLButtonElement
	}>()
	const ordered = useMemo(() => [...timeline].reverse(), [timeline])
	const sameDay = !!other && chartDate(active).slice(0, 10) === chartDate(other).slice(0, 10)
	const axis = useTrendAxis(ordered, 'overview', active, label)
	const { current } = axis
	const rows = useMemo(() => prepareRows(groups, ordered), [groups, ordered])
	const canvas = 'budget' in active
	// The run picker may contain years of entries. Keep it stable while scrubbing.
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
							<span>Run</span>
							<time dateTime={chartDate(current)} title={label(current)}>
								{runLabel(current, sameDay || current !== active)}
							</time>
						</div>
					</div>
					<div className="run-count">
						{timeline.length} {timeline.length === 1 ? 'run' : 'runs'}
					</div>
				</div>
				<div className="history-row column-head">
					<span>{canvas ? 'Metric · Minimap' : 'Operation · Input'}</span>
					<svg ref={axis.measurePlot} height="24" aria-hidden="true">
						<DateAxis axis={axis} y={16} />
					</svg>
					{other && <span className="ref-value">Reference</span>}
					<span>Value</span>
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
										<span>{i === 0 && group.name}</span>
										<span>{[line.label, group.unit].filter(Boolean).join(' · ')}</span>
									</button>
									{samples.length ? (
										<svg height="32" {...axis.interaction(group, row, onCompare)}>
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
								ordered={ordered}
								trigger={detailRow.trigger}
								onClose={() => setDetailRow(undefined)}
							/>
						)}
					</div>
				)
			})}
		</div>
	)
}
