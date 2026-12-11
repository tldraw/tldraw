import { useSearchParams } from 'react-router-dom'

/** The /dev/components/* pages' theme, from `?theme=dark` so it survives reloads and links. */
export type GalleryTheme = 'light' | 'dark'

export function useGalleryTheme(): [GalleryTheme, (theme: GalleryTheme) => void] {
	const [params, setParams] = useSearchParams()
	const theme = params.get('theme') === 'dark' ? 'dark' : 'light'
	const setTheme = (next: GalleryTheme) => {
		setParams(
			(current) => {
				const updated = new URLSearchParams(current)
				if (next === 'dark') updated.set('theme', 'dark')
				else updated.delete('theme')
				return updated
			},
			{ replace: true }
		)
	}
	return [theme, setTheme]
}
