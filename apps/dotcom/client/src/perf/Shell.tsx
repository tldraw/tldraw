import { Dialog } from 'radix-ui'
import { useState, type ReactNode } from 'react'
import type { BenchmarkRun } from '../../../../../internal/shared/perf'
import { TlaButton } from '../tla/components/TlaButton/TlaButton'
import { TlaIcon } from '../tla/components/TlaIcon/TlaIcon'
import { TlaSidebarWorkspaceLink } from '../tla/components/TlaSidebar/components/TlaSidebarWorkspaceLink'
import { CopyLink, Menu, Popup, RunDetails, ThemeToggle } from './controls'
import { machineKey, machineLabel } from './data'
import type { Mode } from './theme'
import sidebar from '../tla/components/TlaSidebar/sidebar.module.css'

type Suite = 'canvas' | 'sdk'

interface Section {
	title: string
	items: [string, string][]
}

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

export function Shell({
	suite,
	mode,
	all,
	machine,
	onMachine,
	sections,
	selected,
	onSelect,
	howWeMeasure,
	active,
	choices,
	onRun,
	url,
	children,
}: {
	suite: Suite
	mode: Mode
	all: BenchmarkRun[]
	machine: string
	onMachine(key: string): void
	sections: Section[]
	selected: string
	onSelect(key: string): void
	howWeMeasure: ReactNode
	active: BenchmarkRun
	choices: [string, string][]
	onRun(id: string): void
	url: string
	children: ReactNode
}) {
	const [collapsed, setCollapsed] = useState(false)
	const [mobile, setMobile] = useState(false)
	const machines = new Map(all.map((r) => [machineKey(r), machineLabel(r)]))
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
			<div className={sidebar.sidebarWorkspaceSwitcher}>
				<Menu
					name="Benchmark suite"
					value={suite}
					items={[
						['canvas', 'Canvas interactions'],
						['sdk', 'SDK microbenchmarks'],
					]}
					onChange={(next) => location.assign(next === 'sdk' ? '/perf?suite=sdk' : '/perf')}
				/>
			</div>
			<div className={sidebar.sidebarWorkspaceSwitcher}>
				<Menu
					name="Machine"
					value={machine}
					items={[['', 'All machines'], ...machines]}
					onChange={onMachine}
				/>
			</div>
			<div className={sidebar.sidebarDivider} />
			<div className={sidebar.sidebarContent}>
				{sections.map(({ title, items }) => (
					<section key={title} className={sidebar.sidebarSection}>
						<h2>{title}</h2>
						{items.map(([key, label]) => (
							<button
								key={key}
								className={sidebar.sidebarActionButton + ' ' + sidebar.hoverable}
								data-active={selected === key}
								aria-pressed={selected === key}
								onClick={() => {
									onSelect(key)
									setMobile(false)
								}}
							>
								{label}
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
					{howWeMeasure}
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
					<Menu name="Run" value={active.id} items={choices} onChange={onRun} />
					<div className="actions">
						<ThemeToggle mode={mode} />
						<RunDetails run={active} />
						<CopyLink url={url} />
					</div>
				</header>
				<div className="report">{children}</div>
			</main>
		</div>
	)
}
