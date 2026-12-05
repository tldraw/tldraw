import { Dialog, Select } from 'radix-ui'
import { useEffect, useState, type ReactElement, type ReactNode } from 'react'
import type { Run } from '../../../../../internal/shared/perf'
import { TLA_MENU_POSITION } from '../tla/components/tla-menu/tla-menu-position'
import { TlaButton } from '../tla/components/TlaButton/TlaButton'
import { TlaCtaButton } from '../tla/components/TlaCtaButton/TlaCtaButton'
import { TlaIcon } from '../tla/components/TlaIcon/TlaIcon'
import { fmt, machineLabel, timestamp } from './data'
import menu from '../tla/components/tla-menu/menu.module.css'
import sidebar from '../tla/components/TlaSidebar/sidebar.module.css'

// TlaMenuSelect portals into the active editor. This route has no editor, so use the document portal.
export function Menu({
	name,
	inSidebar = false,
	value,
	items,
	onChange,
}: {
	name: string
	inSidebar?: boolean
	value: string
	items: [string, string][]
	onChange(value: string): void
}) {
	return (
		<Select.Root value={value || 'none'} onValueChange={(v) => onChange(v === 'none' ? '' : v)}>
			<Select.Trigger
				aria-label={name}
				className={
					inSidebar
						? sidebar.sidebarWorkspaceSwitcherTrigger + ' ' + sidebar.hoverable
						: menu.menuSelectTrigger + ' picker'
				}
			>
				<span className={inSidebar ? sidebar.sidebarWorkspaceSwitcherLabel : 'selected'}>
					{items.find(([id]) => id === value)?.[1]}
				</span>
				<TlaIcon icon={inSidebar ? 'chevron-up-down' : 'chevron-down'} />
			</Select.Trigger>
			<Select.Portal>
				<Select.Content
					className={menu.menuSelectContent + ' options'}
					position="popper"
					align={inSidebar ? 'start' : 'end'}
					{...TLA_MENU_POSITION}
				>
					<Select.Viewport>
						{items.map(([id, label]) => (
							<Select.Item key={id} value={id || 'none'} className={menu.menuSelectOption}>
								<Select.ItemIndicator>
									<TlaIcon icon="check" />
								</Select.ItemIndicator>
								<Select.ItemText>{label}</Select.ItemText>
							</Select.Item>
						))}
					</Select.Viewport>
				</Select.Content>
			</Select.Portal>
		</Select.Root>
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
						<div className="tlui-dialog__header">
							<Dialog.Title className="tlui-dialog__header__title">{title}</Dialog.Title>
							<Dialog.Close className={sidebar.sidebarToggle} aria-label="Close">
								<TlaIcon icon="close" />
							</Dialog.Close>
						</div>
						<div className="tlui-dialog__body">{children}</div>
						<div className="tlui-dialog__footer__actions">
							<Dialog.Close asChild>
								<TlaButton>Done</TlaButton>
							</Dialog.Close>
						</div>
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
