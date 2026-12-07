import type { SVGProps } from 'react'

export function LibraryIcon(props: SVGProps<SVGSVGElement>) {
	return (
		<svg
			width="18"
			height="18"
			viewBox="0 0 15 15"
			fill="currentColor"
			aria-hidden="true"
			{...props}
		>
			<path d="M4.5 8a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5m6 0a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5m-6 1a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3m6 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3m-6-7a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5m6 0a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5m-6 1a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3m6 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3" />
		</svg>
	)
}
