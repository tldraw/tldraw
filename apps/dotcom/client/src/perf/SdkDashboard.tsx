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
import { MicroMeasurements } from './micro-results'
import { MicroTrends } from './MicroTrends'
import { Shell, Unavailable, type Nav } from './Shell'
import type { Mode } from './theme'

const descriptions: Record<MicroMetric, string> = {
	time: 'Median time per operation. Lower is faster.',
	allocated: 'Estimated JavaScript allocations per operation. Sampling can miss small allocations.',
	heap: 'Change in live JavaScript heap per operation after garbage collection. A negative value means less memory remained. Look for repeatable growth across runs.',
}
const groupDescriptions: Record<string, string> = {
	arrows:
		'Moves keep every arrow’s geometry observed, including arrows away from the moving shape. The stack case arranges connected pairs. Painting is excluded. ',
	shapes: 'One operation edits the whole batch of rectangles. ',
	store: 'Each operation writes, reads or validates the entire set of shapes. ',
	sync: 'Each operation diffs or broadcasts the entire set of changed shapes. ',
	camera:
		'Each sample averages 60 camera steps through a mixed scene, including culling and the rendering list. Painting is excluded. ',
}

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
			howWeMeasure={
				<>
					<p>
						Run <code>pnpm bench</code> from the repository root and refresh this page. Use{' '}
						<code>--filter camera</code> to run matching cases or <code>--time-only</code> to skip
						memory profiling.
					</p>
					<p>
						Node runs the production SDK with a jsdom container. No React canvas is mounted. Older
						runs used headless Chrome. Small operations run in calibrated batches. For larger edits
						we reset the scene before each sample. Setup and checks are outside the measurement.
					</p>
					<p>
						Memory profiling runs separately. Allocations are sampled on the benchmark stack. Heap
						change covers the whole JavaScript heap, including caches and runtime activity. Neither
						includes GPU memory.
					</p>
				</>
			}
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
			<p className="metric-description">
				{groupDescriptions[group] ?? ''}
				{descriptions[measure]}
			</p>
			{warning && (
				<p id="warning" role="status">
					These runs may use different environments. Check the machine and runtime version before
					comparing results.
				</p>
			)}
			{!available ? (
				<p role="status">
					No runs on this machine include these cases. Choose another machine, group or size.
				</p>
			) : noMemory ? (
				<p role="status">
					No memory samples for these cases. Run <code>pnpm bench</code> without{' '}
					<code>--time-only</code>, or select Time.
				</p>
			) : (
				<div className="micro">
					<MicroTrends
						timeline={timeline}
						runs={runs}
						key={group + measure + size}
						{...{ active, other, measure, charts, label }}
						choices={choices}
						onCompare={(compare) => change({ compare })}
						onSelect={selectRun}
					/>
					<details>
						<summary>Measurements and samples</summary>
						<MicroMeasurements active={active} other={other} measure={measure} charts={charts} />
					</details>
				</div>
			)}
		</Shell>
	)
}
