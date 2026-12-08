import { useEffect, useState } from 'react'
import { getStoredThemePreference } from '../utils/local-session-state'

// Routes outside the editor providers have no theme context.
export function useIsDark() {
	const [prefersDark, setPrefersDark] = useState(
		() =>
			typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches
	)
	useEffect(() => {
		const query = window.matchMedia?.('(prefers-color-scheme: dark)')
		if (!query) return
		const onChange = () => setPrefersDark(query.matches)
		query.addEventListener('change', onChange)
		return () => query.removeEventListener('change', onChange)
	}, [])
	const storedTheme = getStoredThemePreference()
	return storedTheme ? storedTheme === 'dark' : prefersDark
}
