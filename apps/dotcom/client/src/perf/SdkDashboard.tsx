import { useSearchParams } from 'react-router-dom'
import { microMetrics, type MicroMetric, type MicroRun } from '../../../../../internal/shared/perf'
import { Menu } from './controls'
import { chartDate, machineKey, machineLabel, ranges, sameEnvironment, selectRuns } from './data'
import { capitalize, groupTitle, microCharts, microGroups, reading, sizeLabel } from './micro-data'
import { MicroMeasurements } from './micro-results'
import { MicroTrends } from './MicroTrends'
import { Shell, Unavailable } from './Shell'
import type { Mode } from './theme'

const priority = ['editor', 'shapes', 'camera', 'state', 'store', 'sync']
const descriptions: Record<MicroMetric, string> = {
	time: 'Median time per operation. Lower is faster.',
	allocated: 'Estimated JavaScript allocations per operation. Sampling can miss small allocations.',
	heap: 'Change in live JavaScript heap per operation after garbage collection. A negative value means less memory remained. Look for repeatable growth across runs.',
}
const groupDescriptions: Record<string, string> = {
	shapes: 'One operation edits the whole batch of rectangles. ',
	store: 'Each operation writes, reads or validates the entire set of shapes. ',
	sync: 'Each operation diffs or broadcasts the entire set of changed shapes. ',
	camera:
		'Each sample averages 60 camera steps through a mixed scene, including culling and the rendering list. Painting is excluded. ',
}

export function SdkDashboard({ feed, mode }: { feed: MicroRun[]; mode: Mode }) {
	const [params, setParams] = useSearchParams()
	const machine = params.get('machine') ?? ''
	const onMachine = feed.filter((r) => !machine || machineKey(r) === machine)
	const catalog = microGroups(onMachine)
	const rank = (k: string) => (priority.includes(k) ? priority.indexOf(k) : priority.length)
	const categories = [...catalog.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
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
	let selected = selectRuns(feed, params, include)
	// A run pinned in another group or measurement may lack these cases. Show the latest
	// matching run rather than an error, unless the linked run doesn't exist at all.
	if (!selected && feed.some((r) => r.id === params.get('run') || r.id === params.get('compare'))) {
		const latest = new URLSearchParams(params)
		latest.delete('run')
		latest.delete('compare')
		selected = selectRuns(feed, latest, include)
	}
	if (!selected) return <Unavailable href="/perf?suite=sdk" />
	const { all, runs, active, other } = selected
	const range = ranges.find(([id]) => id === params.get('range'))?.[0] ?? 'all'
	const since = (days: string) => Date.parse(chartDate(runs[0])) - Number(days) * 86400000
	const visible =
		range === 'all' ? runs : runs.filter((r) => Date.parse(chartDate(r)) >= since(range))
	const timeline = visible.includes(active) ? visible : runs
	const period = timeline === visible ? range : 'all'
	const displayed = other ? [...timeline, other] : timeline
	const charts = microCharts(catalog.get(group) ?? new Map(), sizes, displayed, measure)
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
		suite: 'sdk',
		machine,
		range: period,
		run: active.id,
		compare: other?.id ?? '',
		group,
		measure,
		size: size ? String(size) : 'all',
	}
	function change(patch: Partial<typeof selection>) {
		const next = new URLSearchParams(selection)
		// Changing a filter shouldn't pin the automatically chosen previous run.
		if (!params.has('compare')) next.delete('compare')
		for (const [key, value] of Object.entries(patch)) {
			if (value === undefined) next.delete(key)
			else next.set(key, value)
		}
		setParams(next, { replace: true, preventScrollReset: true })
	}
	function selectRun(run: string) {
		change(run === other?.id ? { run, compare: undefined } : { run })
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
			suite="sdk"
			mode={mode}
			all={all}
			machine={machine}
			onMachine={(key) => {
				const keep = !key || machineKey(active) === key
				change({
					machine: key,
					run: keep ? active.id : '',
					compare: keep && other && (!key || machineKey(other) === key) ? other.id : undefined,
				})
			}}
			sections={[{ title: 'Microbenchmarks', items: categories.map((k) => [k, groupTitle(k)]) }]}
			selected={group}
			onSelect={(k) => change({ group: k, ...(k !== group && { size: 'all' }) })}
			howWeMeasure={
				<>
					<p>
						Run <code>pnpm bench:micro</code> from the repository root and refresh this page. Use{' '}
						<code>--filter camera</code> to run matching cases or <code>--time-only</code> to skip
						memory profiling.
					</p>
					<p>
						Headless Chrome runs the production SDK without mounting a canvas. Small operations run
						in calibrated batches. For larger edits we reset the scene before each sample. Setup and
						checks are outside the measurement.
					</p>
					<p>
						Memory profiling runs separately. Allocations are sampled on the benchmark stack. Heap
						change covers the whole page, including caches and browser activity. Neither includes
						GPU memory.
					</p>
				</>
			}
			active={active}
			choices={choices}
			onRun={selectRun}
			url={location.origin + location.pathname + '?' + new URLSearchParams(selection)}
		>
			<div className="heading">
				<h1 className="tla-text_ui__big">{groupTitle(group)}</h1>
				<div className="filters">
					<Menu
						name="Time range"
						value={period}
						items={ranges}
						onChange={(range) =>
							change(
								range !== 'all' && Date.parse(chartDate(active)) < since(range)
									? { range, run: runs[0].id, compare: undefined }
									: { range }
							)
						}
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
			<p className="description">
				{groupDescriptions[group] ?? ''}
				{descriptions[measure]}
			</p>
			{timeline.some((r) => r.historicalCommitDate) && (
				<p>The timeline uses commit dates. Run details include the measurement date.</p>
			)}
			{warning && (
				<p id="warning" role="status">
					These runs may use different environments. Check the machine and browser before comparing
					results.
				</p>
			)}
			{noMemory ? (
				<p role="status">
					No memory samples for these cases. Run <code>pnpm bench:micro</code> without{' '}
					<code>--time-only</code>, or select Time.
				</p>
			) : (
				<>
					{other && (
						<p className="spread-note">
							≈ marks a change that may be measurement noise. Repeat the benchmark to check.
						</p>
					)}
					<MicroTrends
						runs={timeline}
						title={groupTitle(group)}
						{...{ active, other, measure, charts, label }}
						onSelect={selectRun}
					/>
					<div className="heading">
						<h2>Measurements</h2>
						<Menu
							name="Compare with"
							value={other?.id ?? ''}
							items={[['', 'Compare with…'], ...choices.filter(([id]) => id !== active.id)]}
							onChange={(compare) => change({ compare })}
						/>
					</div>
					<MicroMeasurements active={active} other={other} measure={measure} charts={charts} />
				</>
			)}
		</Shell>
	)
}
