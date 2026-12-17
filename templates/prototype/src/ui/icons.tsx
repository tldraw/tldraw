import { ReactNode } from 'react'

function Icon({ children }: { children: ReactNode }) {
	return (
		<svg
			width="16"
			height="16"
			viewBox="0 0 16 16"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.25"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden
		>
			{children}
		</svg>
	)
}

export function SelectIcon() {
	return (
		<Icon>
			<path d="M3.5 2.5 12 7.2l-3.9 1-1.6 3.8z" />
		</Icon>
	)
}

export function HandIcon() {
	return (
		<Icon>
			<path d="M5.5 8V3.8a1 1 0 0 1 2 0V7m0-3.8V2.8a1 1 0 0 1 2 0V7m0-3a1 1 0 0 1 2 0v4.5c0 2.8-1.8 5-4.5 5-1.6 0-2.6-.7-3.5-2l-1.8-2.8a1 1 0 0 1 1.6-1.2L5.5 9" />
		</Icon>
	)
}

export function FrameIcon() {
	return (
		<Icon>
			<path d="M5 2v12M11 2v12M2 5h12M2 11h12" />
		</Icon>
	)
}

export function TextIcon() {
	return (
		<Icon>
			<path d="M3 4V3h10v1M8 3v10M6 13h4" />
		</Icon>
	)
}

export function ArrowIcon() {
	return (
		<Icon>
			<path d="M3 13 13 3M7 3h6v6" />
		</Icon>
	)
}

export function NoteIcon() {
	return (
		<Icon>
			<path d="M3 3h10v6l-4 4H3z" />
			<path d="M9 13V9h4" />
		</Icon>
	)
}

export function CommentIcon() {
	return (
		<Icon>
			<path d="M8 13.5A5.5 5.5 0 1 0 2.5 8c0 1 .3 2 .8 2.8L2.5 13.5l2.7-.8c.8.5 1.8.8 2.8.8z" />
		</Icon>
	)
}

export function MinusIcon() {
	return (
		<Icon>
			<path d="M4 8h8" />
		</Icon>
	)
}

export function PlusIcon() {
	return (
		<Icon>
			<path d="M4 8h8M8 4v8" />
		</Icon>
	)
}

export function FitIcon() {
	return (
		<Icon>
			<path d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3" />
		</Icon>
	)
}

export function LogoMark() {
	return (
		<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
			<rect x="1" y="1" width="7" height="7" rx="2" fill="var(--ui-accent)" />
			<rect x="10" y="1" width="7" height="7" rx="3.5" fill="var(--ui-text)" />
			<rect x="1" y="10" width="16" height="7" rx="2" fill="var(--ui-text)" opacity="0.25" />
		</svg>
	)
}
