/* eslint-disable tldraw/jsx-no-literals */
import { ReactNode } from 'react'
import { useGalleryTheme } from './dev-gallery-theme-param'

/** Shared header nav for the /dev/components/* inventory pages. */
export function DevComponentsNav(): ReactNode {
	const [theme, setTheme] = useGalleryTheme()
	const search = theme === 'dark' ? '?theme=dark' : ''
	const link = { color: 'var(--tl-color-primary)', textDecoration: 'none' } as const
	return (
		<nav
			style={{
				display: 'flex',
				flexWrap: 'wrap',
				columnGap: 16,
				rowGap: 6,
				whiteSpace: 'nowrap',
				marginBottom: 24,
				fontFamily: 'var(--tla-font-ui)',
				fontSize: 13,
			}}
		>
			<span style={{ color: 'var(--tl-color-text-3)' }}>dev / components:</span>
			<a href={`/dev/components/buttons${search}`} style={link}>
				buttons
			</a>
			<a href={`/dev/components/inputs${search}`} style={link}>
				inputs
			</a>
			<a href={`/dev/components/typography${search}`} style={link}>
				typography
			</a>
			<a href={`/dev/components/dialogs${search}`} style={link}>
				dialogs
			</a>
			<a href={`/dev/components/menus${search}`} style={link}>
				menus
			</a>
			<a href={`/dev/components/icons${search}`} style={link}>
				icons
			</a>
			<a href={`/dev/components/tiles${search}`} style={link}>
				tiles
			</a>
			<a href={`/dev/components/cards${search}`} style={link}>
				cards
			</a>
			<a href={`/dev/components/panels${search}`} style={link}>
				panels
			</a>
			<a href={`/dev/components/rows${search}`} style={link}>
				rows
			</a>
			<a href={`/dev/components/avatars${search}`} style={link}>
				avatars
			</a>
			<a href={`/dev/components/links${search}`} style={link}>
				links
			</a>
			<a href={`/dev/components/overlays${search}`} style={link}>
				overlays
			</a>
			<a href={`/dev/components/form-controls${search}`} style={link}>
				form controls
			</a>
			<a href={`/dev/components/presence${search}`} style={link}>
				presence
			</a>
			<a href={`/dev/components/logo${search}`} style={link}>
				logo
			</a>
			<a href={`/dev/components/states${search}`} style={link}>
				states
			</a>
			<a href={`/dev/components/empty${search}`} style={link}>
				empty
			</a>
			<a href={`/dev/components/sidebar${search}`} style={link}>
				sidebar map
			</a>
			<a href={`/dev/components/editor${search}`} style={link}>
				editor map
			</a>
			<a href={`/dev/components/timestamps${search}`} style={link}>
				dates
			</a>
			<a href={`/dev/components/identity${search}`} style={link}>
				identity
			</a>
			<a href={`/dev/components/z-index${search}`} style={link}>
				z-index
			</a>
			<a href={`/dev/components/shadows${search}`} style={link}>
				shadows
			</a>
			<a href={`/dev/components/colors${search}`} style={link}>
				colors
			</a>
			<a href={`/dev/components/spacing${search}`} style={link}>
				spacing
			</a>
			<a href={`/dev/components/motion${search}`} style={link}>
				motion
			</a>
			<a href={`/dev/components/breakpoints${search}`} style={link}>
				breakpoints
			</a>
			<a href={`/dev/components/toolbars${search}`} style={link}>
				toolbars
			</a>
			<a href={`/dev/components/style-panel${search}`} style={link}>
				style panel
			</a>
			<a href={`/dev/components/kbd${search}`} style={link}>
				kbd
			</a>
			<a href={`/dev/components/dividers${search}`} style={link}>
				dividers
			</a>
			<label style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
				<input
					type="checkbox"
					checked={theme === 'dark'}
					onChange={(e) => setTheme(e.currentTarget.checked ? 'dark' : 'light')}
				/>
				dark theme
			</label>
		</nav>
	)
}
