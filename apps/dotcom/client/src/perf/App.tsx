import 'tldraw/tldraw.css'
import '../tla/styles/tla.css'
import { Dialog } from 'radix-ui'
import { useEffect, useState } from 'react'
import {
	metrics,
	parseHistory,
	sizes,
	type Metric,
	type Run,
} from '../../../../../internal/shared/perf'
import { TlaButton } from '../tla/components/TlaButton/TlaButton'
import { TlaCtaButton } from '../tla/components/TlaCtaButton/TlaCtaButton'
import { TlaIcon } from '../tla/components/TlaIcon/TlaIcon'
import { TlaSidebarWorkspaceLink } from '../tla/components/TlaSidebar/components/TlaSidebarWorkspaceLink'
import { Menu, Popup } from './controls'
import { chartDate, fmt, fetchJson, machineKey } from './data'
import { Charts, Measurements } from './results'
import sidebar from '../tla/components/TlaSidebar/sidebar.module.css'
import './perf.css'

const groups: Record<string, Metric[]> = {
	'Frame timing': ['p95', 'p99', 'p50', 'fps', 'missedPct', 'longFrames'],
	'Main thread': ['cpuMs', 'scriptMs', 'styleMs', 'layoutMs'],
	Interaction: ['updates'],
}
const ranges: [string, string][] = [
	['all', 'All time'],
	['7', 'Last 7 days'],
	['30', 'Last 30 days'],
	['90', 'Last 90 days'],
]
const machineLabel = (r: Run) => r.machine + ' · ' + (r.machineId?.slice(0, 8) ?? 'CPU only')
const timestamp = (date: string) => date.slice(0, 10) + ' ' + date.slice(11, 16) + ' UTC'
function sameEnvironment(a: Run, b: Run) {
	return (
		!!a.machineId &&
		a.machineId === b.machineId &&
		a.machine === b.machine &&
		a.cores === b.cores &&
		a.memory === b.memory &&
		a.os === b.os &&
		a.chrome === b.chrome &&
		a.viewport === b.viewport &&
		Math.abs(a.budget / b.budget - 1) < 0.1
	)
}
function RunDetails({ run }: { run: Run }) {
	const fields = {
		Measured: timestamp(run.date),
		'Commit date': run.historicalCommitDate && timestamp(run.historicalCommitDate),
		Machine: machineLabel(run),
		'Logical CPUs': run.cores,
		Memory: run.memory && fmt(run.memory / 2 ** 30) + ' GiB',
		System: run.os,
		Chrome: run.chrome,
		Viewport: run.viewport,
		'Idle frame interval': fmt(run.budget) + ' ms',
		'Repetitions per case': run.repetitions,
		Commit: (
			<a href={'https://github.com/tldraw/tldraw/commit/' + run.revision}>
				{run.revision.slice(0, 8)} ↗
			</a>
		),
	}
	return (
		<Popup
			title="Run details"
			trigger={
				<TlaCtaButton secondary>
					<span>Run details</span>
				</TlaCtaButton>
			}
		>
			<dl>
				{Object.entries(fields).map(
					([name, value]) =>
						value != null && (
							<div key={name}>
								<dt>{name}</dt>
								<dd>{value}</dd>
							</div>
						)
				)}
			</dl>
		</Popup>
	)
}
function CopyLink({ url }: { url: string }) {
	const [message, setMessage] = useState('')
	useEffect(() => {
		if (!message) return
		const timeout = window.setTimeout(() => setMessage(''), 2000)
		return () => window.clearTimeout(timeout)
	}, [message])
	return (
		<TlaCtaButton
			onClick={async () => {
				try {
					await navigator.clipboard.writeText(url)
					setMessage('Copied')
				} catch {
					setMessage('Copy failed')
				}
			}}
		>
			<span>
				<TlaIcon icon="link" />
			</span>
			<span aria-live="polite">{message || 'Copy link'}</span>
		</TlaCtaButton>
	)
}
function seriesFor(run: Run) {
	return run.historicalCommitDate ? 'weekly' : 'regular'
}
function Dashboard({ all: feed }: { all: Run[] }) {
	const [params, setParams] = useState(() => new URLSearchParams(location.search))
	const [collapsed, setCollapsed] = useState(false)
	const [mobile, setMobile] = useState(false)
	const linked = feed.find((r) => r.id === params.get('run'))
	const series = linked ? seriesFor(linked) : (params.get('series') ?? seriesFor(feed[0]))
	const historical = series === 'weekly'
	const sorted = [...feed].sort((a, b) => chartDate(b).localeCompare(chartDate(a)))
	const all = sorted.filter((r) => seriesFor(r) === series)
	const alternate = sorted.find((r) => seriesFor(r) !== series)
	const machine =
		params.get('machine') ??
		(params.has('run') || params.has('compare') ? '' : machineKey(all[0] ?? feed[0]))
	const runs = all.filter((r) => !machine || machineKey(r) === machine)
	const active = params.get('run') ? runs.find((r) => r.id === params.get('run')) : runs[0]
	const comparison = params.get('compare')
	const other =
		comparison === null && active
			? runs.find((r) => chartDate(r) < chartDate(active) && sameEnvironment(active, r))
			: runs.find((r) => r.id === comparison)
	if (!active || (comparison && !other))
		return (
			<div className="status">
				<p>
					A linked run is unavailable. <a href="/perf">View the latest run</a>
				</p>
				<TlaButton onClick={() => location.reload()}>Try again</TlaButton>
			</div>
		)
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
	function change(patch: Partial<typeof selection>) {
		const next = new URLSearchParams(selection)
		for (const [key, value] of Object.entries(patch)) {
			if (value === undefined) next.delete(key)
			else next.set(key, value)
		}
		history.replaceState(null, '', '?' + next + location.hash)
		setParams(next)
	}
	const label = (r: Run) =>
		[timestamp(chartDate(r)), !machine && machineLabel(r), r.revision.slice(0, 8)]
			.filter(Boolean)
			.join(' · ')
	const choices = runs.map((r): [string, string] => [r.id, label(r)])
	const machines = new Map(all.map((r) => [machineKey(r), machineLabel(r)]))
	const warning =
		(other && !sameEnvironment(active, other)) ||
		(historyView && timeline.some((r) => r !== active && !sameEnvironment(active, r)))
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
					href="https://github.com/tldraw/tldraw/tree/main/apps/examples/e2e/bench"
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
					<div className="heading">
						<h1 className="tla-text_ui__big">{metrics[metric]}</h1>
						<div className="tabs">
							{['History', 'Board size'].map((name, i) => (
								<button
									key={name}
									aria-pressed={historyView === (i === 0)}
									onClick={() => change({ view: i ? 'sizes' : 'history' })}
								>
									{name}
								</button>
							))}
						</div>
					</div>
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
					{historical && (
						<p>
							Historical SDK builds are plotted by commit date. The selected build was measured{' '}
							{timestamp(active.date)} on a fixed test page. Dependencies were reconstructed and may
							differ from the original build.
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
						{...{ active, metric, historyView, size, label }}
						onSelect={(run) => change({ run, compare: undefined })}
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
					{other && (
						<p>
							Comparing the selected run with {label(other)}. Changes are relative to this
							reference.
						</p>
					)}
					<Measurements {...{ active, other, metric }} />
				</div>
			</main>
		</div>
	)
}

export function App() {
	const [runs, setRuns] = useState<Run[]>()
	const [failed, setFailed] = useState(false)
	const [attempt, setAttempt] = useState(0)
	useEffect(() => {
		let current = true
		fetchJson('history.json')
			.then(parseHistory)
			.then((h) => {
				if (current) setRuns(h.runs.reverse())
			})
			.catch(() => {
				if (current) setFailed(true)
			})
		return () => {
			current = false
		}
	}, [attempt])
	if (runs?.length) return <Dashboard all={runs} />
	return (
		<div className="status">
			<a href="/">tldraw</a>
			<h1>SDK performance</h1>
			<p role="status">
				{failed
					? 'Benchmark history is unavailable. Please try again.'
					: runs
						? 'No benchmark runs have been published yet.'
						: 'Loading benchmark history…'}
			</p>
			{(failed || runs) && (
				<TlaButton
					onClick={() => {
						setFailed(false)
						setRuns(undefined)
						setAttempt(attempt + 1)
					}}
				>
					Try again
				</TlaButton>
			)}
		</div>
	)
}
