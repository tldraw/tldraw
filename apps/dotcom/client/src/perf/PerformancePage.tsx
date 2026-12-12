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
	loadFilters,
	restoreFilters,
	saveFilters,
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
import { Charts } from './results'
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
function parseInteraction(params: URLSearchParams): [Interaction, boolean] {
	const requested = params.get('interaction') ?? ''
	// Links from before Translate replaced the separate drag interactions.
	if (requested === 'drag' || requested === 'drag-many')
		return ['translate', requested === 'drag-many']
	const interaction = Object.hasOwn(interactions, requested) ? (requested as Interaction) : 'pan'
	return [interaction, params.get('selected') === '100']
}

function CanvasDashboard({ feed, mode, nav }: { feed: Run[]; mode: Mode; nav: Nav }) {
	const { params } = nav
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
		range: selected.range,
		run: active.id,
		compare: other?.id ?? '',
		interaction,
		...((pair || requestedMany) && { selected: requestedMany ? '100' : '1' }),
		view: historyView ? 'history' : 'sizes',
		size: String(size),
	}
	const label = (r: Run) =>
		[timestamp(chartDate(r)), !machine && machineLabel(r), r.revision.slice(0, 8)]
			.filter(Boolean)
			.join(' · ')
	const choices = runs.map((r): [string, string] => [r.id, label(r)])
	const warning =
		historyView &&
		((other && !sameEnvironment(active, other)) ||
			timeline.some((r) => r !== active && !sameEnvironment(active, r)))

	function change(patch: Partial<typeof selection>) {
		nav.update(updateFilters(params, selection, patch))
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
				else change({ interaction: next as Interaction })
			}}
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
							{historyView && (
								<Menu
									name="Shapes on the board"
									value={String(size)}
									items={sizes.map((n) => [String(n), fmt(n) + ' shapes on the board'])}
									onChange={(size) => change({ size })}
								/>
							)}
						</div>
					</div>
					{!available && <p role="status">No matching runs for this interaction.</p>}
					{available && warning && (
						<p id="warning" role="status">
							Different machines, browsers or refresh rates.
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
						/>
					)}
				</TlaMenuTabsPage>
			</TlaMenuTabsRoot>
			{available && all.some((r) => r.historicalCommitDate) && (
				<Microbenchmarks machine={machine} />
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
	const [query, setParams] = useSearchParams()
	const [saved, setSaved] = useState(loadFilters)
	const canvas = useFeed<Run>('history.json')
	const sdkRuns = useFeed<MicroRun>('sdk.json')
	if (canvas === undefined || sdkRuns === undefined)
		return <Status message="Loading benchmark history…" />
	if (!canvas?.length && !sdkRuns?.length)
		return (
			<Status
				message={
					canvas === null && sdkRuns === null
						? 'Benchmark history is unavailable.'
						: 'No benchmark runs have been published yet.'
				}
				retry
			/>
		)
	const runtimeParams = new URLSearchParams(query)
	if (!query.has('runtime')) runtimeParams.set('runtime', saved.get('sdk.runtime') ?? 'node')
	const { feed: sdk, runtime, canSwitch } = sdkHistory(sdkRuns ?? [], runtimeParams)
	const canvasLink =
		query.has('interaction') ||
		query.has('view') ||
		query.get('suite') === 'canvas' ||
		canvas?.some((run) => run.id === query.get('run')) ||
		(!query.size && saved.get('suite') === 'canvas')
	const showSdk = !!sdk.length && (!canvas?.length || !canvasLink)
	const suite = showSdk ? 'sdk' : 'canvas'
	const params = restoreFilters(suite, query, saved, showSdk ? sdk : canvas!)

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
		params,
		update(next) {
			setSaved(saveFilters(suite, next))
			setParams(next, { replace: true, preventScrollReset: true })
		},
		go(key) {
			const [kind, id] = key.split(':')
			const target = kind === 'sdk' ? 'sdk' : 'canvas'
			const feed = target === 'sdk' ? sdk : canvas!
			const next = restoreFilters(target, new URLSearchParams(), saved, feed)
			const machine = params.get('machine')
			if (!next.has('machine') && machine && feed.some((r) => machineKey(r) === machine)) {
				next.set('machine', machine)
			}
			const range = params.get('range')
			if (range) next.set('range', range)
			if (kind === 'sdk') next.set('runtime', runtime)
			next.set(kind === 'sdk' ? 'group' : 'interaction', id)
			setSaved(saveFilters(target, next))
			setParams(next)
		},
	}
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
			{retry && <TlaButton onClick={() => location.reload()}>Try again</TlaButton>}
		</div>
	)
}
