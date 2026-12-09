import { getFromLocalStorage, setInLocalStorage } from '@tldraw/utils'
import { useEffect, useSyncExternalStore } from 'react'
import { useIsDark } from '../tla/hooks/useIsDark'
import { uiThemeColors } from '../tla/hooks/useUITheme'
import { UI_THEMES } from '../tla/themes/ui-themes'
import { getLocalSessionState } from '../tla/utils/local-session-state'

export type Mode = 'light' | 'dark'
// Kept apart from the app session so flipping the dashboard doesn't change the editor's theme.
const key = 'tldraw-perf-theme'
const listeners = new Set<() => void>()

function override(): Mode | null {
	const value = getFromLocalStorage(key)
	return value === 'light' || value === 'dark' ? value : null
}

function subscribe(fn: () => void) {
	listeners.add(fn)
	return () => listeners.delete(fn)
}

export function toggleMode(current: Mode) {
	setInLocalStorage(key, current === 'dark' ? 'light' : 'dark')
	for (const fn of listeners) fn()
}

export function useMode(): Mode {
	const app = useIsDark() ? 'dark' : 'light'
	const mode = useSyncExternalStore(subscribe, override) ?? app
	useEffect(() => {
		const { colorTheme } = getLocalSessionState()
		const theme = UI_THEMES.find((entry) => entry.id === colorTheme)
		if (!theme) return
		const colors = uiThemeColors(theme[mode])
		colors.apply(document.body)
		return () => colors.clear(document.body)
	}, [mode])
	useEffect(() => {
		// theme-init.js paints the root from the app's theme before React loads, and
		// globals.css falls back to the OS scheme unless data-theme matches.
		const html = document.documentElement
		const previous = html.getAttribute('data-theme')
		html.setAttribute('data-theme', mode)
		html.style.backgroundColor = ''
		html.style.color = ''
		html.style.colorScheme = mode
		return () => {
			if (previous) html.setAttribute('data-theme', previous)
			else html.removeAttribute('data-theme')
		}
	}, [mode])
	useEffect(() => {
		function onKeyDown(e: KeyboardEvent) {
			if (e.key === '/' && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
				e.preventDefault()
				toggleMode(mode)
			}
		}
		window.addEventListener('keydown', onKeyDown)
		return () => window.removeEventListener('keydown', onKeyDown)
	}, [mode])
	return mode
}
