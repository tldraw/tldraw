import { useShowTooltips } from 'tldraw'
import { SendIcon } from './icons'

/** @public */
export interface SendButtonProps {
	/** The button's accessible name (e.g. "Send"). Shown as a return-arrow icon, so this is its label. */
	label: string
	disabled?: boolean
	onClick?(): void
}

/** The button that posts a comment — a return arrow. @public @react */
export function SendButton({ label, disabled, onClick }: SendButtonProps) {
	const showTooltips = useShowTooltips()
	return (
		<button
			className="tlui-cmt-send"
			type="button"
			disabled={disabled}
			onClick={onClick}
			aria-label={label}
			title={showTooltips ? label : undefined}
		>
			<SendIcon />
		</button>
	)
}
