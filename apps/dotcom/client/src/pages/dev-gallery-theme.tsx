import classNames from 'classnames'
import { ReactNode, Ref, useState } from 'react'
import { Tldraw, TldrawProps, TLUserPreferences, useTldrawCurrentUser } from 'tldraw'
import { useGalleryTheme } from './dev-gallery-theme-param'

/**
 * The scrollable root of a gallery page, with the same theme classes as TlaRootProviders.
 */
export function GalleryRoot({
	children,
	ref,
}: {
	children: ReactNode
	ref?: Ref<HTMLDivElement>
}): ReactNode {
	const [theme] = useGalleryTheme()
	return (
		<div
			ref={ref}
			className={classNames('tla tl-container tla-theme-container', {
				'tla-theme__light tl-theme__light': theme === 'light',
				'tla-theme__dark tl-theme__dark': theme === 'dark',
			})}
			// .tl-container is the editor's flex, full-height, overflow-hidden layout root; a gallery
			// page is a normal scrollable block.
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			{children}
		</div>
	)
}

/**
 * Tldraw with an in-memory user whose colour scheme follows the gallery theme: a stored preference
 * would otherwise override the editor's colorScheme prop. The user's own preferences stay untouched.
 */
export function GalleryTldraw(props: TldrawProps): ReactNode {
	const [theme] = useGalleryTheme()
	const [preferences, setPreferences] = useState<TLUserPreferences>({ id: 'dev-components' })
	const user = useTldrawCurrentUser({
		userPreferences: { ...preferences, colorScheme: theme },
		setUserPreferences: setPreferences,
	})
	return <Tldraw user={user} {...props} />
}
