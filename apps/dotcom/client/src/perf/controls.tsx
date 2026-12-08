import { Dialog } from 'radix-ui'
import { useEffect, useId, useState, type ReactElement, type ReactNode } from 'react'
import {
	TldrawUiDialogHeader,
	TldrawUiDialogTitle,
	TldrawUiDialogBody,
	TldrawUiDialogFooter,
} from 'tldraw'
import type { BenchmarkRun } from '../../../../../internal/shared/perf'
import { TlaMenuSelect } from '../tla/components/tla-menu/tla-menu'
import { TlaButton } from '../tla/components/TlaButton/TlaButton'
import { TlaCtaButton } from '../tla/components/TlaCtaButton/TlaCtaButton'
import { TlaIcon } from '../tla/components/TlaIcon/TlaIcon'
import { fmt, machineLabel, timestamp } from './data'
import { toggleMode, type Mode } from './theme'
import sidebar from '../tla/components/TlaSidebar/sidebar.module.css'

export function Menu({
	name,
	label,
	value,
	items,
	onChange,
}: {
	name: string
	label?: string
	value: string
	items: [string, string][]
	onChange(value: string): void
}) {
	return (
		<TlaMenuSelect
			id={useId()}
			aria-label={name}
			label={label ?? items.find(([id]) => id === value)?.[1] ?? name}
			value={value || 'none'}
			options={items.map(([id, label]) => ({ value: id || 'none', label }))}
			onChange={(id) => onChange(id === 'none' ? '' : id)}
		/>
	)
}

export function Popup({
	title,
	trigger,
	children,
}: {
	title: string
	trigger: ReactElement
	children: ReactNode
}) {
	return (
		<Dialog.Root>
			<Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
			<Dialog.Portal>
				<Dialog.Overlay className="tlui-dialog__overlay" />
				<div className="tlui-dialog__positioner">
					<Dialog.Content className="tlui-dialog__content popup" aria-describedby={undefined}>
						<TldrawUiDialogHeader>
							<TldrawUiDialogTitle>{title}</TldrawUiDialogTitle>
							<Dialog.Close className={sidebar.sidebarToggle} aria-label="Close">
								<TlaIcon icon="close" />
							</Dialog.Close>
						</TldrawUiDialogHeader>
						<TldrawUiDialogBody>{children}</TldrawUiDialogBody>
						<TldrawUiDialogFooter className="tlui-dialog__footer__actions">
							<Dialog.Close asChild>
								<TlaButton>Done</TlaButton>
							</Dialog.Close>
						</TldrawUiDialogFooter>
					</Dialog.Content>
				</div>
			</Dialog.Portal>
		</Dialog.Root>
	)
}

export function RunDetails({ run }: { run: BenchmarkRun }) {
	const fields = {
		Measured: timestamp(run.date),
		'Commit date': run.historicalCommitDate && timestamp(run.historicalCommitDate),
		Machine: machineLabel(run),
		'Logical CPUs': run.cores,
		Memory: run.memory && fmt(run.memory / 2 ** 30) + ' GiB',
		System: run.os,
		Chrome: run.chrome || undefined,
		Node: run.node,
		Viewport: run.node ? undefined : run.viewport,
		'Idle frame interval': 'budget' in run ? fmt(run.budget) + ' ms' : undefined,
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

export function ThemeToggle({ mode }: { mode: Mode }) {
	const label = mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
	return (
		<button
			className={sidebar.sidebarToggle + ' theme-toggle'}
			aria-label={label}
			title={label + ' (' + (/Mac|iP/.test(navigator.platform) ? '⌘' : 'Ctrl+') + '/)'}
			onClick={() => toggleMode(mode)}
		>
			<svg viewBox="0 0 18 18" width="15" height="15" aria-hidden="true">
				{mode === 'dark' ? (
					<g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
						<circle cx="9" cy="9" r="3.25" />
						<path d="M9 1.75v1.5M9 14.75v1.5M1.75 9h1.5M14.75 9h1.5M3.87 3.87l1.06 1.06M13.07 13.07l1.06 1.06M3.87 14.13l1.06-1.06M13.07 4.93l1.06-1.06" />
					</g>
				) : (
					<path
						d="M15.25 10.6A6.5 6.5 0 1 1 7.4 2.75a5 5 0 0 0 7.85 7.85Z"
						fill="none"
						stroke="currentColor"
						strokeWidth="1.5"
						strokeLinejoin="round"
					/>
				)}
			</svg>
		</button>
	)
}

export function CopyLink({ url }: { url: string }) {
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
