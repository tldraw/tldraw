import { Dialog } from 'radix-ui'
import { useEffect, useId, useState, type ReactElement, type ReactNode } from 'react'
import {
	TldrawUiDialogHeader,
	TldrawUiDialogTitle,
	TldrawUiDialogBody,
	TldrawUiDialogFooter,
} from 'tldraw'
import type { Run } from '../../../../../internal/shared/perf'
import { TlaMenuSelect } from '../tla/components/tla-menu/tla-menu'
import { TlaButton } from '../tla/components/TlaButton/TlaButton'
import { TlaCtaButton } from '../tla/components/TlaCtaButton/TlaCtaButton'
import { TlaIcon } from '../tla/components/TlaIcon/TlaIcon'
import { fmt, machineLabel, timestamp } from './data'
import sidebar from '../tla/components/TlaSidebar/sidebar.module.css'

export function Menu({
	name,
	value,
	items,
	onChange,
}: {
	name: string
	value: string
	items: [string, string][]
	onChange(value: string): void
}) {
	return (
		<TlaMenuSelect
			id={useId()}
			aria-label={name}
			label={items.find(([id]) => id === value)?.[1] ?? name}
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

export function RunDetails({ run }: { run: Run }) {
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
