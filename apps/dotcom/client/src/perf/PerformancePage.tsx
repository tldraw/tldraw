import { useEffect, useState } from 'react'
import { Helmet } from 'react-helmet-async'
import { useSearchParams } from 'react-router-dom'
import '../tla/styles/tla.css'
import {
	caseKey,
	parseHistory,
	sizes,
	type BenchmarkRun,
	type MicroRun,
	type Run,
	type Workload,
} from '../../../../../internal/shared/perf'
import {
	TlaMenuTabsRoot,
	TlaMenuTabsTabs,
	TlaMenuTabsTab,
	TlaMenuTabsPage,
} from '../tla/components/tla-menu/tla-menu'
import { TlaButton } from '../tla/components/TlaButton/TlaButton'
import { Menu } from './controls'
import {
	chartDate,
	fmt,
	fetchJson,
	machineKey,
	machineLabel,
	timestamp,
	ranges,
	selectRuns,
	updateFilters,
	sameEnvironment,
} from './data'
import { groupTitle, microGroups, orderedGroups, sdkHistory } from './micro-data'
import { Microbenchmarks } from './Microbenchmarks'
import { Charts, Measurements } from './results'
import { SdkDashboard } from './SdkDashboard'
import { Shell, Unavailable, type Nav, type Section } from './Shell'
import { useMode, type Mode } from './theme'
import './perf.css'

const interactions = {
	pan: 'Pan',
	zoom: 'Zoom',
	resize: 'Resize',
	rotate: 'Rotate',
	translate: 'Translate',
}
type Interaction = keyof typeof interactions
const transforms: Partial<Record<Interaction, [Workload, Workload]>> = {
	resize: ['resize', 'resize-many'],
	rotate: ['rotate', 'rotate-many'],
	translate: ['drag', 'drag-many'],
}
function describe(interaction: Interaction, many: boolean, size: number) {
	const board = ' on a board of ' + fmt(size) + ' shapes.'
	const what = many ? '100 selected shapes' : 'one selected shape'
	switch (interaction) {
		case 'pan':
			return 'Scrolls the camera around' + board
		case 'zoom':
			return 'Zooms the camera out and back in' + board
		case 'resize':
			return 'Drags the bottom-right selection handle to resize ' + what + board
		case 'rotate':
			return 'Drags the rotation handle to rotate ' + what + board
		case 'translate':
			return 'Drags ' + what + board
	}
}
function parseInteraction(params: URLSearchParams): [Interaction, boolean] {
	const requested = params.get('interaction') ?? ''
	// Links from before Translate replaced the separate drag interactions.
	if (requested === 'drag' || requested === 'drag-many')
		return ['translate', requested === 'drag-many']
	const interaction = Object.hasOwn(interactions, requested) ? (requested as Interaction) : 'pan'
	return [interaction, params.get('selected') === '100']
}

function CanvasInstructions() {
	return (
		<>
			Run <code>pnpm bench:canvas</code> for the full canvas suite, then import the report with{' '}
			<code>pnpm bench:feed .bench/&lt;timestamp&gt;/working.json</code> and reload this page.
		</>
	)
}

function CanvasDashboard({ feed, mode, nav }: { feed: Run[]; mode: Mode; nav: Nav }) {
	const [params, setParams] = useSearchParams()
	const [interaction, requestedMany] = parseInteraction(params)
	const pair = transforms[interaction]
	const many = !!pair && requestedMany
	const scenario: Workload = pair ? pair[many ? 1 : 0] : (interaction as Workload)
	const size = sizes.find((n) => String(n) === params.get('size')) ?? 3500
	const measured = (r: Run) => r.results[caseKey(scenario, size, false)] !== undefined
	const selected = selectRuns(feed, params, measured)
	if (!selected) return <Unavailable href="/perf" />
	const { machine, all, runs, active, other, available, timeline, period, rangeFilters } = selected
	const historyView = params.get('view') !== 'sizes'
	const selection = {
		machine,
		range: period,
		run: active.id,
		compare: other?.id ?? '',
		interaction,
		...(pair && { selected: many ? '100' : '1' }),
		view: historyView ? 'history' : 'sizes',
		size: String(size),
	}
	const label = (r: Run) =>
		[timestamp(chartDate(r)), !machine && machineLabel(r), r.revision.slice(0, 8)]
			.filter(Boolean)
			.join(' · ')
	const choices = runs.map((r): [string, string] => [r.id, label(r)])
	const historical = (historyView ? timeline : [active, ...(other ? [other] : [])]).some(
		(r) => r.historicalCommitDate
	)
	const exceedsOriginalLimit = (run: Run) => chartDate(run) < '2024-05-19'
	const showBoardLimit =
		exceedsOriginalLimit(active) ||
		(other && exceedsOriginalLimit(other)) ||
		(historyView && size === 3500 && timeline.some(exceedsOriginalLimit))
	const warning =
		(other && !sameEnvironment(active, other)) ||
		(historyView && timeline.some((r) => r !== active && !sameEnvironment(active, r)))

	function change(patch: Partial<Record<keyof typeof selection | 'selected', string>>) {
		setParams(updateFilters(params, selection, patch), { replace: true, preventScrollReset: true })
	}
	function selectRun(run: string) {
		change({ run })
	}
	return (
		<Shell
			mode={mode}
			all={all}
			machine={machine}
			onMachine={(machine) => change({ machine })}
			sections={nav.sections}
			selected={'canvas:' + interaction}
			onSelect={(key) => {
				const [kind, next] = key.split(':')
				if (kind !== 'canvas') nav.go(key)
				else
					change({
						interaction: next,
						selected: transforms[next as Interaction] && selection.selected,
					})
			}}
			howWeMeasure={
				<>
					<p>
						Each production build runs in Chrome on the same seeded boards. We schedule 90 inputs
						over 1.5 seconds, with the minimap open and closed. Each result is the median across
						repetitions after a warm-up.
					</p>
					<p>
						P95 is the frame interval at or below which 95% of intervals fall. Lower frame times are
						better. Animation callbacks approximate what reaches the display. Chrome can combine
						inputs, so check observed updates alongside CPU time.
					</p>
				</>
			}
			active={active}
			choices={choices}
			onRun={selectRun}
			url={location.origin + location.pathname + '?' + new URLSearchParams(selection)}
		>
			{available && selected.notice && <p role="status">{selected.notice}</p>}
			<TlaMenuTabsRoot activeTab={selection.view} onTabChange={(view) => change({ view })}>
				<div className="heading">
					<h1 className="tla-text_ui__big">{interactions[interaction]}</h1>
					<TlaMenuTabsTabs>
						<TlaMenuTabsTab id="history">History</TlaMenuTabsTab>
						<TlaMenuTabsTab id="sizes">Board size</TlaMenuTabsTab>
					</TlaMenuTabsTabs>
				</div>
				<TlaMenuTabsPage id={selection.view}>
					<div className="context">
						<span>
							{machineLabel(active)} · {active.repetitions} repetitions per case
						</span>
						<div className="filters">
							{historyView && (
								<Menu
									name="Time range"
									value={period}
									items={ranges}
									onChange={(range) => change(rangeFilters(range))}
								/>
							)}
							{pair && (
								<Menu
									name="Selected shapes"
									value={many ? '100' : '1'}
									items={[
										['1', '1 selected shape'],
										['100', '100 selected shapes'],
									]}
									onChange={(selected) => change({ selected })}
								/>
							)}
							<Menu
								name="Shapes on the board"
								value={String(size)}
								items={sizes.map((n) => [String(n), fmt(n) + ' shapes on the board'])}
								onChange={(size) => change({ size })}
							/>
						</div>
					</div>
					<p className="description">{describe(interaction, many, size)}</p>
					{!available && (
						<p role="status">
							No runs match this interaction{machine && ' on this machine'}.{' '}
							{machine && 'Choose another machine or collect new measurements. '}
							<CanvasInstructions />
						</p>
					)}
					{available && historical && (
						<p>
							Historical SDK builds are plotted by commit date and measured on a fixed test page.
							Dependencies were reconstructed and may differ from the original build. Run details
							show when each build was measured.
							{showBoardLimit &&
								' Before May 19, 2024, the editor limited shape creation to 2,000 per page. The 3,500-shape test loads the board in batches to exceed that limit.'}
						</p>
					)}
					{available && warning && (
						<p id="warning" role="status">
							These runs may use different environments. Hardware, browser and refresh rate changes
							can affect the comparison.
						</p>
					)}
					{available && (
						<Charts
							timeline={timeline}
							runs={runs}
							other={other}
							choices={choices}
							onCompare={(compare) => change({ compare })}
							active={active}
							scenario={scenario}
							historyView={historyView}
							size={size}
							label={label}
							onSelect={selectRun}
						/>
					)}
				</TlaMenuTabsPage>
			</TlaMenuTabsRoot>
			{available && (
				<>
					{!historyView && (
						<>
							<div className="heading">
								<h2>Measurements</h2>
								<Menu
									name="Compare with"
									value={other?.id ?? ''}
									items={[['', 'Compare with…'], ...choices.filter(([id]) => id !== active.id)]}
									onChange={(compare) => change({ compare })}
								/>
							</div>
							{other && (
								<p>
									Comparing the selected run with {label(other)}. Changes are relative to this
									reference.
								</p>
							)}
						</>
					)}
					<details open={!historyView} key={selection.view}>
						<summary>{historyView ? 'Measurements and samples' : 'Selected board size'}</summary>
						<Measurements active={active} other={other} scenario={scenario} size={size} />
					</details>
					{all.some((r) => r.historicalCommitDate) && <Microbenchmarks machine={machine} />}
				</>
			)}
		</Shell>
	)
}

export function Component() {
	const mode = useMode()
	return (
		<>
			<Helmet
				bodyAttributes={{
					class: `perf-page tl-container tl-theme__${mode} tla-theme__${mode}`,
				}}
			>
				<title>SDK performance • tldraw</title>
				<meta
					name="description"
					content="Track tldraw SDK performance across commits, canvas interactions and microbenchmarks."
				/>
			</Helmet>
			<PerformancePage mode={mode} />
		</>
	)
}

// undefined while loading, null if the feed couldn't be read.
function useFeed<T extends BenchmarkRun>(file: 'history.json' | 'sdk.json') {
	const [runs, setRuns] = useState<T[] | null>()
	useEffect(() => {
		let current = true
		fetchJson(file)
			.then((h) => parseHistory(h, file))
			.then((h) => current && setRuns(h.runs.reverse() as T[]))
			.catch(() => current && setRuns(null))
		return () => {
			current = false
		}
	}, [file])
	return runs
}

function PerformancePage({ mode }: { mode: Mode }) {
	const [params, setParams] = useSearchParams()
	const canvas = useFeed<Run>('history.json')
	const sdkRuns = useFeed<MicroRun>('sdk.json')
	if (canvas === undefined || sdkRuns === undefined)
		return <Status message="Loading benchmark history…" />
	if (!canvas?.length && !sdkRuns?.length)
		return (
			<Status
				message={
					canvas === null && sdkRuns === null
						? 'Benchmark history is unavailable. Please try again.'
						: 'No benchmark runs have been published yet.'
				}
				retry
			/>
		)
	const { feed: sdk, runtime, canSwitch } = sdkHistory(sdkRuns ?? [], params)
	const sections: Section[] = []
	if (sdk.length)
		sections.push({
			title: 'Microbenchmarks',
			items: orderedGroups(microGroups(sdk)).map((k) => ['sdk:' + k, groupTitle(k)]),
		})
	if (canvas?.length)
		sections.push({
			title: 'Interactions',
			items: Object.entries(interactions).map(([k, label]) => ['canvas:' + k, label]),
		})
	const nav: Nav = {
		sections,
		go(key) {
			const [kind, id] = key.split(':')
			const feed: BenchmarkRun[] = (kind === 'sdk' ? sdk : canvas) ?? []
			const next = new URLSearchParams()
			const machine = params.get('machine')
			if (machine && feed.some((r) => machineKey(r) === machine)) next.set('machine', machine)
			const range = params.get('range')
			if (range) next.set('range', range)
			if (kind === 'sdk') next.set('runtime', runtime)
			next.set(kind === 'sdk' ? 'group' : 'interaction', id)
			setParams(next)
		},
	}
	const canvasLink =
		params.has('interaction') ||
		params.has('view') ||
		params.get('suite') === 'canvas' ||
		canvas?.some((run) => run.id === params.get('run'))
	const showSdk = !!sdk.length && (!canvas?.length || !canvasLink)
	return showSdk ? (
		<SdkDashboard feed={sdk} mode={mode} nav={nav} runtime={runtime} canSwitch={canSwitch} />
	) : (
		<CanvasDashboard feed={canvas!} mode={mode} nav={nav} />
	)
}

function Status({ message, retry }: { message: string; retry?: boolean }) {
	return (
		<div className="status">
			<a href="/">tldraw</a>
			<h1>SDK performance</h1>
			<p role="status">{message}</p>
			{retry && (
				<>
					<p>
						Run <code>pnpm bench</code> for SDK microbenchmarks and reload. <CanvasInstructions />
					</p>
					<TlaButton onClick={() => location.reload()}>Try again</TlaButton>
				</>
			)}
		</div>
	)
}
