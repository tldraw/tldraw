import { useState } from 'react'
import { getFromLocalStorage, setInLocalStorage } from 'tldraw'

const storageKey = (sourceId: string) => `tldraw-libraries-browse-folds:${sourceId}`

function readFolds(sourceId: string): ReadonlySet<string> {
	try {
		const parsed = JSON.parse(getFromLocalStorage(storageKey(sourceId)) ?? 'null')
		if (Array.isArray(parsed)) {
			return new Set(parsed.filter((key): key is string => typeof key === 'string'))
		}
	} catch {
		// A corrupt entry folds nothing.
	}
	return new Set()
}

/** The Browse groups the user has folded shut for a source, kept in this browser. */
export function useBrowseFolds(sourceId: string) {
	const [folded, setFolded] = useState(() => readFolds(sourceId))
	const toggle = (key: string) => {
		const next = new Set(folded)
		if (!next.delete(key)) next.add(key)
		setFolded(next)
		setInLocalStorage(storageKey(sourceId), JSON.stringify([...next]))
	}
	return [folded, toggle] as const
}
