import type { TLShapeId } from '@tldraw/tlschema'
import RBush from 'rbush'

export interface SpatialElement extends RBush.BBox {
	id: TLShapeId
}

/**
 * Wrapper around RBush R-tree for efficient spatial queries.
 * Maintains a map of elements currently in the tree for efficient updates.
 */
export class RBushIndex {
	private readonly rBush = new RBush<SpatialElement>()
	private readonly elementsInTree = new Map<TLShapeId, SpatialElement>()

	/**
	 * Search for shapes within the given bounds.
	 * Returns set of shape IDs that intersect with the bounds.
	 */
	search(bounds: RBush.BBox): Set<TLShapeId> {
		const ids = new Set<TLShapeId>()
		for (const element of this.rBush.search(bounds)) ids.add(element.id)
		return ids
	}

	applyBatch(removes: TLShapeId[], upserts: SpatialElement[]): void {
		// On a 10k-shape board, repacking beats individual moves at about half
		// the tree. Small edits should never pay for visiting unchanged shapes.
		const count = removes.length + upserts.length
		const previousSize = this.elementsInTree.size
		const rebuild = count > 1 && count * 2 >= previousSize
		for (const id of removes) {
			const existing = this.elementsInTree.get(id)
			if (!existing) continue
			if (!rebuild) this.rBush.remove(existing)
			this.elementsInTree.delete(id)
		}
		for (const element of upserts) {
			if (!rebuild) {
				const existing = this.elementsInTree.get(element.id)
				if (existing) this.rBush.remove(existing)
				this.rBush.insert(element)
			}
			this.elementsInTree.set(element.id, element)
		}
		if (rebuild) this.rBush.clear().load([...this.elementsInTree.values()])
	}

	clear(): void {
		this.rBush.clear()
		this.elementsInTree.clear()
	}

	getElement(id: TLShapeId): SpatialElement | undefined {
		return this.elementsInTree.get(id)
	}
}
