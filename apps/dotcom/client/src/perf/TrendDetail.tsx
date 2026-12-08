import { Dialog } from 'radix-ui'
import { useMemo, type ReactNode } from 'react'
import type { BenchmarkRun } from '../../../../../internal/shared/perf'
import { TlaIcon } from '../tla/components/TlaIcon/TlaIcon'
import { chartDate, comparisonRuns, fmt, sameEnvironment, timestamp } from './data'
import type { HistoryProps, TrendGroup, TrendRow } from './Trends'
import { tick, useTrendAxis } from './useTrendAxis'

export function DateAxis({
	axis,
	y,
}: {
	axis: Pick<ReturnType<typeof useTrendAxis>, 'ticks' | 'left' | 'right' | 'start' | 'span'>
	y: number
}) {
	const { ticks, left, right, start, span } = axis
	return ticks.map((t) => (
		<text
			key={t}
			x={left + t * (right - left)}
			y={y}
			textAnchor={t === 0 ? 'start' : t === 1 ? 'end' : 'middle'}
		>
			{tick(start + t * span, span)}
		</text>
	))
}

export function Trace<T extends BenchmarkRun>({
	row,
	current,
	other,
	x,
	y,
	detail = false,
}: {
	row: TrendRow<T>
	current: T
	other?: T
	x(run: T): number
	y(value: number): number
	detail?: boolean
}) {
	const { line, segments } = row
	// Scrubbing changes the markers on every row. The history paths stay fixed.
	const paths = useMemo(
		() =>
			segments.map((series) => {
				const points = series.map((r) => ({ r, x: x(r), v: line.value(r)! }))
				const point = (p: (typeof points)[number], sign: number) =>
					p.x + ',' + y(p.v + sign * (line.mad?.(p.r) ?? 0))
				const band =
					!detail && line.mad && points.length > 1
						? [
								...points.map((p) => point(p, 1)),
								...points
									.slice()
									.reverse()
									.map((p) => point(p, -1)),
							].join(' ')
						: undefined
				return {
					first: series[0],
					points,
					band,
					path: points.length > 1 ? points.map((p) => p.x + ',' + y(p.v)).join(' ') : undefined,
				}
			}),
		[segments, line, detail, x, y]
	)
	return paths.map(({ first, points, band, path }) => (
		<g key={first.id} opacity={first === current || sameEnvironment(first, current) ? 1 : 0.45}>
			{band && <polygon fill="currentColor" opacity=".13" points={band} />}
			{path && (
				<polyline fill="none" stroke="currentColor" strokeWidth={detail ? 2 : 1.5} points={path} />
			)}
			{points.map(({ r, x, v }) => {
				const marked = r === current || r === other
				if (!marked && !detail && path) return null
				return (
					<circle
						key={r.id}
						cx={x}
						cy={y(v)}
						r={marked ? (detail ? 4.5 : 3.2) : points.length > 60 ? 1.5 : 2.25}
						data-point={r === current ? 'current' : r === other ? 'reference' : undefined}
					/>
				)
			})}
		</g>
	))
}

function Revision({ run }: { run: BenchmarkRun }) {
	return (
		<a
			href={'https://github.com/tldraw/tldraw/commit/' + run.revision}
			target="_blank"
			rel="noreferrer"
		>
			{run.revision.slice(0, 8)} ↗
		</a>
	)
}

function TrendDialog({
	trigger,
	onClose,
	children,
}: {
	trigger: HTMLButtonElement
	onClose(): void
	children: ReactNode
}) {
	return (
		<Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open) onClose()
			}}
		>
			<Dialog.Portal>
				<Dialog.Overlay className="tlui-dialog__overlay" />
				<div className="tlui-dialog__positioner">
					<Dialog.Content
						className="tlui-dialog__content history trend-dialog"
						aria-describedby={undefined}
						onCloseAutoFocus={(e) => {
							e.preventDefault()
							trigger.focus({ preventScroll: true })
						}}
					>
						<div className="trend-detail">{children}</div>
					</Dialog.Content>
				</div>
			</Dialog.Portal>
		</Dialog.Root>
	)
}

export function TrendDetail<T extends BenchmarkRun>({
	group,
	lines,
	focus,
	active,
	other,
	ordered,
	runs,
	label,
	onCompare,
	trigger,
	onClose,
}: HistoryProps<T> & {
	group: TrendGroup<T>
	lines: TrendRow<T>[]
	focus: TrendRow<T>
	ordered: T[]
	trigger: HTMLButtonElement
	onClose(): void
}) {
	const { line } = focus
	const axis = useTrendAxis(ordered, 'detail', active, label)
	const { left, right, x, measurePlot, current, hovered } = axis
	const { ticks, y, logarithmic } = useMemo(
		() => group.axis(lines.flatMap((row) => row.samples.map((run) => row.line.value(run)!))),
		[group, lines]
	)
	const prior = useMemo(
		() => comparisonRuns(runs, active, (run) => line.value(run) !== undefined),
		[active, runs, line]
	)
	const comparisons =
		other && !prior.some(({ run }) => run === other)
			? [{ label: 'Reference', run: other }, ...prior]
			: prior
	const local =
		('localChanges' in active && active.localChanges) ||
		(other && 'localChanges' in other && other.localChanges)
	function reading(run: T) {
		const v = line.value(run)
		const mad = line.mad?.(run)
		return v === undefined
			? '—'
			: group.format(v) + (mad === undefined ? '' : ' ± ' + group.format(mad))
	}
	return (
		<TrendDialog trigger={trigger} onClose={onClose}>
			<div className="heading">
				<Dialog.Title asChild>
					<h3>
						{group.name}{' '}
						<small>{[group.unit, logarithmic && 'Log scale'].filter(Boolean).join(' · ')}</small>
					</h3>
				</Dialog.Title>
				<Dialog.Close aria-label="Close chart">
					<TlaIcon icon="close" />
				</Dialog.Close>
			</div>
			{lines.some((row) => row.samples.length > 0) && (
				<>
					<svg {...axis.interaction(group, focus, onCompare)} ref={measurePlot} height="178">
						{ticks.map((v) => (
							<g key={v}>
								<line x1={left} x2={right} y1={y(v)} y2={y(v)} stroke="var(--tl-color-divider)" />
								<text x={left - 9} y={y(v) + 4} textAnchor="end">
									{group.formatTick?.(v) ?? group.format(v)}
								</text>
							</g>
						))}
						{group.budget !== undefined && (
							<line
								x1={left}
								x2={right}
								y1={y(group.budget)}
								y2={y(group.budget)}
								stroke="var(--perf-muted)"
								strokeDasharray="4 4"
							/>
						)}
						<line
							x1={x(current)}
							x2={x(current)}
							y1={9}
							y2={148}
							stroke="var(--perf-muted)"
							opacity=".5"
						/>
						{lines.map((row) => (
							<g key={row.line.key} data-series={row.line.color}>
								<Trace row={row} x={x} y={y} current={current} other={other} detail />
							</g>
						))}
						<DateAxis axis={axis} y={167} />
					</svg>
					<div className="series-key">
						<div className="series-point">
							{hovered ? (
								<>
									<time dateTime={chartDate(hovered)}>{timestamp(chartDate(hovered))}</time>
									<code>{hovered.revision.slice(0, 8)}</code>
								</>
							) : (
								'—'
							)}
						</div>
						<dl>
							{lines.map(({ line: series }) => {
								const value = series.value(current)
								return (
									<div key={series.key}>
										<dt data-series={series.color}>{series.label || group.name}</dt>
										<dd>
											{value === undefined
												? '—'
												: [group.format(value), group.unit].filter(Boolean).join(' ')}
										</dd>
									</div>
								)
							})}
							{group.budget !== undefined && (
								<div>
									<dt className="idle-interval">Selected idle interval</dt>
									<dd>{fmt(group.budget)} ms</dd>
								</div>
							)}
						</dl>
					</div>
				</>
			)}
			<div className="revision-summary">
				<span>
					{['Selected', line.label, group.unit, timestamp(chartDate(active))]
						.filter(Boolean)
						.join(' · ')}{' '}
					· <Revision run={active} /> · <strong>{reading(active)}</strong>
				</span>
				{other &&
					(other.revision === active.revision ? (
						<span>Same revision</span>
					) : (
						<a
							href={
								'https://github.com/tldraw/tldraw/compare/' +
								other.revision +
								'..' +
								active.revision
							}
							target="_blank"
							rel="noreferrer"
						>
							Compare {other.revision.slice(0, 8)}..{active.revision.slice(0, 8)} ↗
						</a>
					))}
			</div>
			{local && <p>GitHub diff excludes local changes.</p>}
			{line.value(active) === undefined ? (
				<p>Not measured in this run.</p>
			) : (
				<div className="scroll">
					<table>
						<thead>
							<tr>
								<th>Compare with</th>
								<th>Date</th>
								<th>Revision</th>
								<th>{line.mad ? 'Median ± MAD' : 'Median'}</th>
								<th>Change to selected</th>
							</tr>
						</thead>
						<tbody>
							{comparisons.map(({ label, run }) => (
								<tr key={label}>
									<td>
										{run && run !== other ? (
											<button onClick={() => onCompare(run.id)}>{label}</button>
										) : run && run === other && label !== 'Reference' ? (
											label + ' · Reference'
										) : (
											label
										)}
									</td>
									<td>{run ? timestamp(chartDate(run)) : '—'}</td>
									<td>{run ? <Revision run={run} /> : '—'}</td>
									<td>{run ? reading(run) : '—'}</td>
									<td>{run ? line.change(active, run).full : '—'}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</TrendDialog>
	)
}
