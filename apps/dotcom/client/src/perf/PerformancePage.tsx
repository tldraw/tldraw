import { Dialog } from 'radix-ui'
import { useEffect, useState } from 'react'
import { Helmet } from 'react-helmet-async'
import { useSearchParams } from 'react-router-dom'
import '../tla/styles/tla.css'
import {
	metrics,
	parseHistory,
	sizes,
	type Metric,
	type Run,
} from '../../../../../internal/shared/perf'
import {
	TlaMenuTabsRoot,
	TlaMenuTabsTabs,
	TlaMenuTabsTab,
	TlaMenuTabsPage,
} from '../tla/components/tla-menu/tla-menu'
import { TlaButton } from '../tla/components/TlaButton/TlaButton'
import { TlaIcon } from '../tla/components/TlaIcon/TlaIcon'
import { TlaSidebarWorkspaceLink } from '../tla/components/TlaSidebar/components/TlaSidebarWorkspaceLink'
import { useIsDark } from '../tla/hooks/useIsDark'
import { Menu, Popup, RunDetails, CopyLink } from './controls'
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
import sidebar from '../tla/components/TlaSidebar/sidebar.module.css'
import './perf.css'

const groups: Record<string, Metric[]> = {
	'Frame timing': ['p95', 'p99', 'p50', 'fps', 'missedPct', 'longFrames'],
	'Main thread': ['cpuMs', 'scriptMs', 'styleMs', 'layoutMs'],
	Interaction: ['updates'],
}

function Dashboard({ feed }: { feed: Run[] }) {
	const [params, setParams] = useSearchParams()
	const [collapsed, setCollapsed] = useState(false)
	const [mobile, setMobile] = useState(false)
	const selected = selectRuns(feed, params)
	if (!selected)
		return (
			<div className="status">
				<p>
					A linked run is unavailable. <a href="/perf">View the latest run</a>
				</p>
				<TlaButton onClick={() => location.reload()}>Try again</TlaButton>
			</div>
		)
	const { series, machine, all, runs, active, other, alternate } = selected
	const requested = params.get('metric') as Metric
	const metric = Object.hasOwn(metrics, requested) ? requested : 'p95'
	const historyView = params.get('view') !== 'sizes'
	const range = ranges.find(([id]) => id === params.get('range'))?.[0] ?? 'all'
	const since = (days: string) => Date.parse(chartDate(runs[0])) - Number(days) * 86400000
	const visible =
		range === 'all' ? runs : runs.filter((r) => Date.parse(chartDate(r)) >= since(range))
	const timeline = visible.includes(active) ? visible : runs
	const period = timeline === visible ? range : 'all'
	const size = sizes.find((n) => String(n) === params.get('size')) ?? 3500
	const selection = {
		series,
		machine,
		range: period,
		run: active.id,
		compare: other?.id ?? '',
		metric,
		view: historyView ? 'history' : 'sizes',
		size: String(size),
	}
	const label = (r: Run) =>
		[timestamp(chartDate(r)), !machine && machineLabel(r), r.revision.slice(0, 8)]
			.filter(Boolean)
			.join(' · ')
	const choices = runs.map((r): [string, string] => [r.id, label(r)])
	const machines = new Map(all.map((r) => [machineKey(r), machineLabel(r)]))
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
	const nav = (
		<nav
			aria-label="Performance metrics"
			className={sidebar.sidebar + ' perf-sidebar'}
			data-visible="true"
			data-visiblemobile="true"
		>
			<div className={sidebar.sidebarTopRow}>
				<a href="/" aria-label="tldraw home">
					<TlaSidebarWorkspaceLink />
				</a>
				<button
					className={sidebar.sidebarToggle}
					aria-label="Hide sidebar"
					onClick={() => (mobile ? setMobile(false) : setCollapsed(true))}
				>
					<TlaIcon icon="sidebar" />
				</button>
			</div>
			{alternate && (
				<div className={sidebar.sidebarWorkspaceSwitcher}>
					<Menu
						name="Series"
						value={series}
						items={[
							['regular', 'Recorded runs'],
							['weekly', 'Historical commits'],
						]}
						onChange={(series) =>
							change({
								series,
								run: alternate.id,
								machine: machineKey(alternate),
								compare: undefined,
								range: 'all',
							})
						}
					/>
				</div>
			)}
			<div className={sidebar.sidebarWorkspaceSwitcher}>
				<Menu
					name="Machine"
					value={machine}
					items={[['', 'All machines'], ...machines]}
					onChange={(key) => {
						const keep = !key || machineKey(active) === key
						change({
							machine: key,
							run: keep ? active.id : '',
							compare: keep && other && (!key || machineKey(other) === key) ? other.id : undefined,
						})
					}}
				/>
			</div>
			<div className={sidebar.sidebarDivider} />
			<div className={sidebar.sidebarContent}>
				{Object.entries(groups).map(([title, keys]) => (
					<section key={title} className={sidebar.sidebarSection}>
						<h2>{title}</h2>
						{keys.map((k) => (
							<button
								key={k}
								className={sidebar.sidebarActionButton + ' ' + sidebar.hoverable}
								data-active={metric === k}
								aria-pressed={metric === k}
								onClick={() => {
									change({ metric: k })
									setMobile(false)
								}}
							>
								{metrics[k]}
							</button>
						))}
					</section>
				))}
			</div>
			<div className={sidebar.sidebarBottomArea}>
				<div className={sidebar.sidebarDivider} />
				<Popup
					title="How we measure"
					trigger={
						<button className={sidebar.sidebarActionButton + ' ' + sidebar.hoverable}>
							<TlaIcon icon="manual" />
							How we measure
						</button>
					}
				>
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
					<p>
						Compare runs on the same machine and browser. Background activity can affect small
						differences.
					</p>
				</Popup>
				<a
					className={sidebar.sidebarActionButton + ' ' + sidebar.hoverable}
					href="https://github.com/tldraw/tldraw/tree/main/apps/examples/bench"
				>
					<TlaIcon icon="external" />
					Benchmark source
				</a>
			</div>
		</nav>
	)
	return (
		<div id="dashboard">
			{!collapsed && <aside>{nav}</aside>}
			<main>
				<header>
					{collapsed && (
						<button
							className={sidebar.sidebarToggle + ' desktop-toggle'}
							aria-label="Show sidebar"
							onClick={() => setCollapsed(false)}
						>
							<TlaIcon icon="sidebar" />
						</button>
					)}
					<Dialog.Root open={mobile} onOpenChange={setMobile}>
						<Dialog.Trigger
							className={sidebar.sidebarToggle + ' mobile-toggle'}
							aria-label="Choose machine or metric"
						>
							<TlaIcon icon="sidebar" />
						</Dialog.Trigger>
						<Dialog.Portal>
							<Dialog.Overlay className="tlui-dialog__overlay" />
							<Dialog.Content className="mobile-sidebar" aria-describedby={undefined}>
								<Dialog.Title className="sr-only">Machine and metric</Dialog.Title>
								{nav}
							</Dialog.Content>
						</Dialog.Portal>
					</Dialog.Root>
					<strong>SDK performance</strong>
					<TlaIcon icon="chevron-right" className="separator" />
					<Menu
						name="Run"
						value={active.id}
						items={choices}
						onChange={(run) => change({ run, compare: undefined })}
					/>
					<div className="actions">
						<RunDetails run={active} />
						<CopyLink
							url={location.origin + location.pathname + '?' + new URLSearchParams(selection)}
						/>
					</div>
				</header>
				<div className="report">
					<TlaMenuTabsRoot activeTab={selection.view} onTabChange={(view) => change({ view })}>
						<div className="heading">
							<h1 className="tla-text_ui__big">{metrics[metric]}</h1>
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
								{historyView && (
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
											name="Shapes"
											value={String(size)}
											items={sizes.map((n) => [String(n), fmt(n) + ' shapes'])}
											onChange={(size) => change({ size })}
										/>
									</div>
								)}
							</div>
							{series === 'weekly' && (
								<p>
									Historical SDK builds are plotted by commit date. The selected build was measured{' '}
									{timestamp(active.date)} on a fixed test page. Dependencies were reconstructed and
									may differ from the original build.
									{showBoardLimit &&
										' Before May 19, 2024, the editor limited shape creation to 2,000 per page. The 3,500-shape test loads the board in batches to exceed that limit.'}
								</p>
							)}
							{warning && (
								<p id="warning" role="status">
									These runs may use different environments. Hardware, browser and refresh rate
									changes can affect the comparison.
								</p>
							)}
							<Charts
								runs={timeline}
								active={active}
								metric={metric}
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
					{other && (
						<p>
							Comparing the selected run with {label(other)}. Changes are relative to this
							reference.
						</p>
					)}
					<Measurements active={active} other={other} metric={metric} />
					{series === 'weekly' && <Microbenchmarks machine={machine} />}
				</div>
			</main>
		</div>
	)
}

export function Component() {
	const theme = useIsDark() ? 'dark' : 'light'
	return (
		<>
			<Helmet
				bodyAttributes={{
					class: `perf-page tl-container tl-theme__${theme} tla-theme__${theme}`,
				}}
			>
				<title>SDK performance • tldraw</title>
				<meta
					name="description"
					content="Track tldraw SDK performance across commits, board sizes and canvas interactions."
				/>
			</Helmet>
			<PerformancePage />
		</>
	)
}

function PerformancePage() {
	const [runs, setRuns] = useState<Run[] | null>()

	useEffect(() => {
		let current = true
		fetchJson('history.json')
			.then(parseHistory)
			.then((h) => {
				if (current) setRuns(h.runs.reverse())
			})
			.catch(() => {
				if (current) setRuns(null)
			})
		return () => {
			current = false
		}
	}, [])
	if (runs?.length) return <Dashboard feed={runs} />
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
			{runs !== undefined && <TlaButton onClick={() => location.reload()}>Try again</TlaButton>}
		</div>
	)
}
