import { addFlushObserver, react } from '@tldraw/state'
import { debugFlags } from '../utils/debug-flags'
import type { Editor } from './Editor'

// An effect per shape on a shared signal is visited on every change to that signal, even when it
// doesn't re-run, so the change costs more as the board grows. This logs any change that visits
// more effects than the page has shapes, naming the effects, so the readers can be keyed instead
// (see `editor.isShapeHovered` and the other `isShape*` methods).
const MIN_EFFECTS = 100

export function warnOnFanOut(editor: Editor): () => void {
	const warned = new Set<string>()
	let stopObserving: (() => void) | null = null
	const stopReacting = react('warn on fan-out', () => {
		if (!debugFlags.warnOnFanOut.get()) {
			stopObserving?.()
			stopObserving = null
			return
		}
		stopObserving ??= addFlushObserver((atoms, visited) => {
			const shapeCount = editor.getCurrentPageShapeIds().size
			if (visited.size < Math.max(MIN_EFFECTS, shapeCount)) return
			const byName = new Map<string, number>()
			for (const effect of visited) {
				const name = effect.name.replace(/shape:[\w-]+/g, 'shape:*')
				byName.set(name, (byName.get(name) ?? 0) + 1)
			}
			const top = [...byName].sort((a, b) => b[1] - a[1]).slice(0, 5)
			// Once per changed signal and top effect, so a drag doesn't flood the console.
			const key = atoms.map((a) => a.name).join(',') + ' → ' + top[0][0]
			if (warned.has(key)) return
			warned.add(key)
			console.warn(
				`[tldraw] Changing ${atoms.map((a) => a.name).join(', ')} visited ${visited.size} effects with ${shapeCount} shapes on the page:\n` +
					top.map(([name, count]) => `  ${count} × ${name}`).join('\n')
			)
		})
	})
	return () => {
		stopReacting()
		stopObserving?.()
	}
}
