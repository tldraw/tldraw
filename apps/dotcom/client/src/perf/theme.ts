import { getFromLocalStorage, setInLocalStorage } from '@tldraw/utils'
import { useEffect, useSyncExternalStore } from 'react'
import { useIsDark } from '../tla/hooks/useIsDark'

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
		// theme-init.js paints the root from the app's theme before React loads.
		const root = document.documentElement.style
		root.backgroundColor = ''
		root.color = ''
		root.colorScheme = mode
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
