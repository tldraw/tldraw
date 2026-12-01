import type { SVGProps } from 'react'

export function CloseIcon(props: SVGProps<SVGSVGElement>) {
	return (
		<svg width="12" height="12" viewBox="0 0 15 15" fill="none" aria-hidden="true" {...props}>
			<path
				fill="currentColor"
				fillRule="evenodd"
				clipRule="evenodd"
				d="M13.059 2.854a.5.5 0 0 0-.707-.708L7.704 6.793 3.06 2.146a.5.5 0 1 0-.707.708L6.998 7.5l-4.646 4.646a.5.5 0 0 0 .707.708l4.646-4.647 4.647 4.647a.5.5 0 0 0 .707-.708L8.412 7.5z"
			/>
		</svg>
	)
}
