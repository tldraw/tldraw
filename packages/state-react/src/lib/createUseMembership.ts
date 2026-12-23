import { computed, react } from '@tldraw/state'
import { WeakCache } from '@tldraw/utils'
import { useMemo, useSyncExternalStore } from 'react'

type Notify = () => void

/**
 * Create a hook for a small, changing set of IDs. Readers of the same source
 * share a single reaction, even when thousands of IDs have subscribers.
 *
 * @internal
 */
export function createUseMembership<Source extends object, Id extends string>(
	name: string,
	read: (source: Source) => readonly (Id | null)[]
) {
	function createSubscriptions(source: Source) {
		const ids = computed(name, () => new Set(read(source)))
		const listeners = new Map<Id, Set<Notify>>()
		let stop: (() => void) | undefined
		function observe() {
			let previous: Set<Id | null> | undefined
			return react(name, () => {
				const prev = previous
				try {
					previous = ids.get()
				} catch {
					// A failed read must surface in React even if the failing ID is unknown.
					previous = undefined
				}
				const next = previous
				if (!prev || !next) {
					for (const group of listeners.values()) {
						for (const notify of group) notify()
					}
					return
				}
				for (const id of prev) {
					if (id !== null && !next.has(id)) listeners.get(id)?.forEach((notify) => notify())
				}
				for (const id of next) {
					if (id !== null && !prev.has(id)) listeners.get(id)?.forEach((notify) => notify())
				}
			})
		}
		return {
			ids,
			subscribe(id: Id, notify: Notify) {
				stop ??= observe()
				let group = listeners.get(id)
				if (!group) {
					group = new Set()
					listeners.set(id, group)
				}
				group.add(notify)
				return () => {
					group.delete(notify)
					if (group.size) return
					listeners.delete(id)
					if (!listeners.size) {
						stop?.()
						stop = undefined
					}
				}
			},
		}
	}
	const sources = new WeakCache<Source, ReturnType<typeof createSubscriptions>>()
	return function useMembership(source: Source, id: Id) {
		const { subscribe, getSnapshot } = useMemo(() => {
			const entry = sources.get(source, createSubscriptions)
			return {
				subscribe: (notify: Notify) => entry.subscribe(id, notify),
				getSnapshot: () => entry.ids.__unsafe__getWithoutCapture().has(id),
			}
		}, [source, id])
		return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
	}
}
