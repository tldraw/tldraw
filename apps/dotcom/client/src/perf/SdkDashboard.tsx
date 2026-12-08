import { useSearchParams } from 'react-router-dom'
import { microMetrics, type MicroMetric, type MicroRun } from '../../../../../internal/shared/perf'
import { Menu } from './controls'
import {
	chartDate,
	machineKey,
	machineLabel,
	ranges,
	sameEnvironment,
	selectRuns,
	updateFilters,
} from './data'
import {
	capitalize,
	groupTitle,
	microCharts,
	microGroups,
	orderedGroups,
	reading,
	sizeLabel,
} from './micro-data'
import { MicroTrends } from './MicroTrends'
import { Shell, Unavailable, type Nav } from './Shell'
import type { Mode } from './theme'

export function SdkDashboard({
	feed,
	mode,
	nav,
	runtime,
	canSwitch,
}: {
	feed: MicroRun[]
	mode: Mode
	nav: Nav
	runtime: string
	canSwitch: boolean
}) {
	const [params, setParams] = useSearchParams()
	const machine = params.get('machine') ?? ''
	const onMachine = feed.filter((r) => !machine || machineKey(r) === machine)
	const catalog = microGroups(feed)
	const categories = orderedGroups(catalog)
	const requested = params.get('group') ?? ''
	const group = catalog.has(requested) ? requested : categories[0]
	const lines = Array.from(catalog.get(group)?.values() ?? []).flat()
	const sizes = [...new Set(lines.flatMap((line) => (line.size ? [line.size] : [])))].sort(
		(a, b) => a - b
	)
	const noun = lines.find((line) => line.size)?.noun ?? 'shape'
	const size = sizes.find((n) => String(n) === params.get('size'))
	const shown = lines.filter((line) => !size || line.size === size)
	const quantity = params.get('measure')
	const measure: MicroMetric = quantity === 'allocated' || quantity === 'heap' ? quantity : 'time'
	const has = (m: MicroMetric) => (r: MicroRun) =>
		shown.some((line) => reading(r, line.key, m) !== undefined)
	const noMemory = measure !== 'time' && !onMachine.some(has(measure))
	const include = has(noMemory ? 'time' : measure)
	const selected = selectRuns(feed, params, include)
	if (!selected) return <Unavailable href="/perf?suite=sdk" />
	const { all, runs, active, other, available, timeline, period, rangeFilters } = selected
	const displayed = other ? [...timeline, other] : timeline
	const charts = microCharts(catalog.get(group) ?? new Map(), displayed, measure)
		.map((chart) => ({
			...chart,
			lines: chart.lines.filter(
				(line) =>
					(!size || line.size === size) &&
					displayed.some((r) => reading(r, line.key, measure) !== undefined)
			),
		}))
		.filter((c) => c.lines.length)
	const selection = {
		runtime,
		machine,
		range: period,
		run: active.id,
		compare: other?.id ?? '',
		group,
		measure,
		size: size ? String(size) : 'all',
	}
	function change(patch: Partial<typeof selection>) {
		setParams(updateFilters(params, selection, patch), { replace: true, preventScrollReset: true })
	}
	function selectRun(run: string) {
		change({ run })
	}
	const label = (r: MicroRun) =>
		[
			chartDate(r).slice(0, 19).replace('T', ' ') + ' UTC',
			!machine && machineLabel(r),
			r.revision.slice(0, 8),
			r.localChanges && 'Local changes',
		]
			.filter(Boolean)
			.join(' · ')
	const choices = runs.map((r): [string, string] => [r.id, label(r)])
	const warning =
		(other && !sameEnvironment(active, other)) ||
		timeline.some((r) => r !== active && !sameEnvironment(active, r))
	return (
		<Shell
			mode={mode}
			all={all}
			machine={machine}
			onMachine={(machine) => change({ machine })}
			sections={nav.sections}
			selected={'sdk:' + group}
			onSelect={(key) => {
				const [kind, k] = key.split(':')
				if (kind !== 'sdk') nav.go(key)
				else change({ group: k, ...(k !== group && { size: 'all' }) })
			}}
			active={active}
			choices={choices}
			onRun={selectRun}
			url={location.origin + location.pathname + '?' + new URLSearchParams(selection)}
		>
			{available && selected.notice && <p role="status">{selected.notice}</p>}
			<div className="heading">
				<h1 className="tla-text_ui__big">{groupTitle(group)}</h1>
				<div className="filters">
					{canSwitch && (
						<Menu
							name="Runtime"
							value={runtime}
							items={[
								['node', 'Node'],
								['chrome', 'Chrome'],
							]}
							onChange={(runtime) =>
								change({ runtime, run: undefined, compare: undefined, machine: '', size: 'all' })
							}
						/>
					)}
					<Menu
						name="Time range"
						value={period}
						items={ranges}
						onChange={(range) => change(rangeFilters(range))}
					/>
					<Menu
						name="Measurement"
						value={measure}
						items={Object.entries(microMetrics)}
						onChange={(m) => change({ measure: m as MicroMetric })}
					/>
					{sizes.length > 0 && (
						<Menu
							name={capitalize(noun) + 's'}
							value={selection.size}
							items={[
								['all', 'All sizes'],
								...sizes.map((n): [string, string] => [String(n), sizeLabel(n, noun)]),
							]}
							onChange={(size) => change({ size })}
						/>
					)}
				</div>
			</div>
			{warning && (
				<p id="warning" role="status">
					Different machines or runtime versions.
				</p>
			)}
			{!available ? (
				<p role="status">No matching runs on this machine.</p>
			) : noMemory ? (
				<p role="status">No memory samples for these cases.</p>
			) : (
				<MicroTrends
					timeline={timeline}
					runs={runs}
					key={group + measure + size}
					{...{ active, other, measure, charts, label }}
					choices={choices}
					onCompare={(compare) => change({ compare })}
				/>
			)}
		</Shell>
	)
}
