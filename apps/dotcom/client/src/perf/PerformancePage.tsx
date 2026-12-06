import { useEffect, useState } from 'react'
import { Helmet } from 'react-helmet-async'
import { useSearchParams } from 'react-router-dom'
import '../tla/styles/tla.css'
import {
	parseHistory,
	scenarios,
	sizes,
	workloads,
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
	sameEnvironment,
} from './data'
import { Microbenchmarks } from './Microbenchmarks'
import { Charts, Measurements } from './results'
import { SdkDashboard } from './SdkDashboard'
import { Shell } from './Shell'
import { useMode, type Mode } from './theme'
import './perf.css'

export function Unavailable({ href }: { href: string }) {
	return (
		<div className="status">
			<p>
				A linked run is unavailable. <a href={href}>View the latest run</a>
			</p>
			<TlaButton onClick={() => location.reload()}>Try again</TlaButton>
		</div>
	)
}

function CanvasDashboard({ feed, mode }: { feed: Run[]; mode: Mode }) {
	const [params, setParams] = useSearchParams()
	const selected = selectRuns(feed, params)
	if (!selected) return <Unavailable href="/perf" />
	const { machine, all, runs, active, other } = selected
	const requested = params.get('interaction') as Workload
	const scenario = Object.hasOwn(workloads, requested) ? requested : 'pan'
	const historyView = params.get('view') !== 'sizes'
	const range = ranges.find(([id]) => id === params.get('range'))?.[0] ?? 'all'
	const since = (days: string) => Date.parse(chartDate(runs[0])) - Number(days) * 86400000
	const visible =
		range === 'all' ? runs : runs.filter((r) => Date.parse(chartDate(r)) >= since(range))
	const timeline = visible.includes(active) ? visible : runs
	const period = timeline === visible ? range : 'all'
	const size = sizes.find((n) => String(n) === params.get('size')) ?? 3500
	const selection = {
		machine,
		range: period,
		run: active.id,
		compare: other?.id ?? '',
		interaction: scenario,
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

	function change(patch: Partial<typeof selection>) {
		const next = new URLSearchParams(selection)
		for (const [key, value] of Object.entries(patch)) {
			if (value === undefined) next.delete(key)
			else next.set(key, value)
		}
		setParams(next, { replace: true, preventScrollReset: true })
	}
	return (
		<Shell
			suite="canvas"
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
			sections={[{ title: 'Interactions', items: scenarios.map((s) => [s, workloads[s]]) }]}
			selected={scenario}
			onSelect={(interaction) => change({ interaction: interaction as Workload })}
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
			onRun={(run) => change({ run, compare: undefined })}
			url={location.origin + location.pathname + '?' + new URLSearchParams(selection)}
		>
			<TlaMenuTabsRoot activeTab={selection.view} onTabChange={(view) => change({ view })}>
				<div className="heading">
					<h1 className="tla-text_ui__big">{workloads[scenario]}</h1>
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
									onChange={(range) =>
										change(
											range !== 'all' && Date.parse(chartDate(active)) < since(range)
												? { range, run: runs[0].id, compare: undefined }
												: { range }
										)
									}
								/>
							)}
							<Menu
								name="Shapes"
								value={String(size)}
								items={sizes.map((n) => [String(n), fmt(n) + ' shapes'])}
								onChange={(size) => change({ size })}
							/>
						</div>
					</div>
					{historical && (
						<p>
							Historical SDK builds are plotted by commit date and measured on a fixed test page.
							Dependencies were reconstructed and may differ from the original build. Run details
							show when each build was measured.
							{showBoardLimit &&
								' Before May 19, 2024, the editor limited shape creation to 2,000 per page. The 3,500-shape test loads the board in batches to exceed that limit.'}
						</p>
					)}
					{warning && (
						<p id="warning" role="status">
							These runs may use different environments. Hardware, browser and refresh rate changes
							can affect the comparison.
						</p>
					)}
					<Charts
						runs={timeline}
						active={active}
						scenario={scenario}
						historyView={historyView}
						size={size}
						label={label}
						onSelect={(run) => change({ run, compare: undefined })}
					/>
				</TlaMenuTabsPage>
			</TlaMenuTabsRoot>
			<div className="heading">
				<h2>Measurements</h2>
				<Menu
					name="Compare with"
					value={other?.id ?? ''}
					items={[['', 'Compare with…'], ...choices.filter(([id]) => id !== active.id)]}
					onChange={(compare) => change({ compare })}
				/>
			</div>
			<p>
				{fmt(size)} shapes.
				{other &&
					' Comparing the selected run with ' +
						label(other) +
						'. Changes are relative to this reference.'}
			</p>
			<Measurements active={active} other={other} scenario={scenario} size={size} />
			{all.some((r) => r.historicalCommitDate) && <Microbenchmarks machine={machine} />}
		</Shell>
	)
}

export function Component() {
	const mode = useMode()
	const [params] = useSearchParams()
	const sdk = params.get('suite') === 'sdk'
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
					content="Track tldraw SDK performance across commits, board sizes and canvas interactions."
				/>
			</Helmet>
			<PerformancePage key={sdk ? 'sdk' : 'canvas'} sdk={sdk} mode={mode} />
		</>
	)
}

function PerformancePage({ sdk, mode }: { sdk: boolean; mode: Mode }) {
	const [runs, setRuns] = useState<BenchmarkRun[] | null>()

	useEffect(() => {
		let current = true
		const request = sdk
			? fetchJson('sdk.json').then((h) => parseHistory(h, 'sdk.json'))
			: fetchJson('history.json').then(parseHistory)
		request
			.then((h) => {
				if (current) setRuns(h.runs.reverse())
			})
			.catch(() => {
				if (current) setRuns(null)
			})
		return () => {
			current = false
		}
	}, [sdk])
	if (runs?.length)
		return sdk ? (
			<SdkDashboard feed={runs as MicroRun[]} mode={mode} />
		) : (
			<CanvasDashboard feed={runs as Run[]} mode={mode} />
		)
	return (
		<div className="status">
			<a href="/">tldraw</a>
			<h1>SDK performance</h1>
			<p role="status">
				{runs === null
					? 'Benchmark history is unavailable. Please try again.'
					: runs
						? 'No benchmark runs have been published yet.'
						: 'Loading benchmark history…'}
			</p>
			{sdk && runs && (
				<p>
					Run <code>pnpm bench:micro</code> locally to collect SDK timings and memory samples, then
					reload this page.
				</p>
			)}
			<p>
				<a href={sdk ? '/perf' : '/perf?suite=sdk'}>
					{sdk ? 'View canvas interactions' : 'View SDK microbenchmarks'} →
				</a>
			</p>
			{runs !== undefined && <TlaButton onClick={() => location.reload()}>Try again</TlaButton>}
		</div>
	)
}
