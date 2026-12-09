import { UnknownRecord } from '@tldraw/store'
import { isShape, isShapeId, TLParentId } from '@tldraw/tlschema'

interface ParentChange {
	before: TLParentId | null
	after: TLParentId | null
}

const noCycles: ReadonlySet<string> = new Set()

/**
 * Concurrent moves can each be valid alone but put a shape inside itself together (#6152).
 * Check the final records so a nesting swap is valid in either order, even when a patch
 * encodes the new parent as a string append.
 */
export class ParentChanges {
	private changes?: Map<string, ParentChange>

	add(id: string, prev: UnknownRecord | null, next: UnknownRecord | null) {
		const before = prev && isShape(prev) ? prev.parentId : null
		const after = next && isShape(next) ? next.parentId : null
		if (before === after) return
		this.changes ??= new Map()
		this.changes.set(id, { before, after })
	}

	getCycleIds(getStored: (id: string) => UnknownRecord | undefined): ReadonlySet<string> {
		const changes = this.changes
		if (!changes) return noCycles

		// Only undecided moves can still change the chain. Compress the stretches between
		// them so siblings and cascading refusals don't keep reading the same ancestors.
		const shortcuts = new Map<string, string | null>()
		const skipped: string[] = []
		const nextMove = (id: string | null): string | null => {
			skipped.length = 0
			while (id && isShapeId(id)) {
				let next = shortcuts.get(id)
				if (next === null) return null
				if (next === undefined) {
					if (changes.has(id)) {
						for (const ancestor of skipped) shortcuts.set(ancestor, id)
						return id
					}
					const record = getStored(id)
					next = isShape(record) ? record.parentId : null
				}
				skipped.push(id)
				// Stop if a previously stored cycle brings us back here.
				shortcuts.set(id, null)
				id = next
			}
			return null
		}

		const refused = new Set<string>()
		const path: string[] = []
		const visiting = new Set<string>()
		for (const [start, { after }] of changes) {
			if (!after || !isShapeId(after) || shortcuts.has(start)) continue
			let id: string | null = start
			while (id) {
				if (visiting.has(id)) {
					// Restore the whole loop together. The prefix is still valid, but the
					// restored parent can close a new cycle with a move on that prefix.
					let member: string
					do {
						member = path.pop()!
						visiting.delete(member)
						refused.add(member)
						shortcuts.set(member, changes.get(member)!.before)
					} while (member !== id)
					id = nextMove(id)
				} else {
					visiting.add(id)
					path.push(id)
					id = nextMove(changes.get(id)!.after)
				}
			}
			for (const member of path) shortcuts.set(member, null)
			path.length = 0
			visiting.clear()
		}
		return refused
	}
}
