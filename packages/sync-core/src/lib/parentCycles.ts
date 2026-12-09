import { UnknownRecord } from '@tldraw/store'
import { isShape, isShapeId, TLParentId } from '@tldraw/tlschema'

/**
 * Concurrent moves can each be valid alone but put a shape inside itself together (#6152).
 * Check the final records so a nesting swap is valid in either order, even when a patch
 * encodes the new parent as a string append.
 */
export class ParentChanges {
	private readonly parents = new Map<string, TLParentId | null>()

	add(id: string, prev: UnknownRecord | null, next: UnknownRecord | null) {
		const before = prev && isShape(prev) ? prev.parentId : null
		const after = next && isShape(next) ? next.parentId : null
		if (before !== after) this.parents.set(id, after)
	}

	getCycleIds(getStored: (id: string) => UnknownRecord | undefined) {
		const refused = new Set<string>()
		if (!this.parents.size) return refused

		const parentOf = (id: string) => {
			if (this.parents.has(id)) return this.parents.get(id)
			const record = getStored(id)
			return isShape(record) ? record.parentId : null
		}

		// Refusing a move restores the old parent, which can make another move cyclic.
		// Reject all changed edges in each cycle together before checking the fallback paths.
		while (true) {
			const visited = new Set<string>()
			const cycles: string[] = []
			for (const [id, parent] of this.parents) {
				if (!parent || !isShapeId(parent) || visited.has(id)) continue
				const path: string[] = []
				let current: string | null | undefined = id
				while (current && isShapeId(current) && !visited.has(current)) {
					visited.add(current)
					path.push(current)
					current = parentOf(current)
				}
				if (!current) continue
				const start = path.indexOf(current)
				if (start === -1) continue
				for (let i = start; i < path.length; i++) {
					if (this.parents.has(path[i])) cycles.push(path[i])
				}
			}
			if (!cycles.length) return refused
			for (const id of cycles) {
				refused.add(id)
				this.parents.delete(id)
			}
		}
	}
}
