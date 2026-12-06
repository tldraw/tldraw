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
	private allIds?: Set<TLShapeId>

	/**
	 * Search for shapes within the given bounds.
	 * Returns set of shape IDs that intersect with the bounds.
	 */
	search(bounds: RBush.BBox): Set<TLShapeId> {
		// RBush exposes the root by reference. When zoomed out to fit the page,
		// skip walking the tree and allocating a result array for every shape.
		const root: RBush.BBox = this.rBush.toJSON()
		if (
			bounds.minX <= root.minX &&
			bounds.minY <= root.minY &&
			bounds.maxX >= root.maxX &&
			bounds.maxY >= root.maxY
		) {
			// Callers may mutate their results. Cloning a Set also avoids rehashing
			// every id on repeated pans and zooms that still contain the whole page.
			this.allIds ??= new Set(this.elementsInTree.keys())
			return new Set(this.allIds)
		}

		const ids = new Set<TLShapeId>()
		for (const element of this.rBush.search(bounds)) ids.add(element.id)
		return ids
	}

	applyBatch(removes: Set<TLShapeId>, upserts: SpatialElement[]): void {
		// On a 10k-shape board, repacking beats individual moves at about half
		// the tree. Small edits should never pay for visiting unchanged shapes.
		const count = removes.size + upserts.length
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
		if (removes.size || previousSize !== this.elementsInTree.size) this.allIds = undefined
	}

	/**
	 * Bulk load elements into the spatial index.
	 * More efficient than individual inserts for initial loading.
	 */
	bulkLoad(elements: SpatialElement[]): void {
		this.allIds = undefined
		this.rBush.load(elements)
		for (const element of elements) {
			this.elementsInTree.set(element.id, element)
		}
	}

	/**
	 * Clear all elements from the spatial index.
	 */
	clear(): void {
		this.allIds = undefined
		this.rBush.clear()
		this.elementsInTree.clear()
	}

	/**
	 * Check if a shape is in the spatial index.
	 */
	has(id: TLShapeId): boolean {
		return this.elementsInTree.has(id)
	}

	/**
	 * Get the raw stored element for a shape, without allocating a Box.
	 * Use when you only need to read the indexed bounds for comparison.
	 *
	 * @internal
	 */
	getElement(id: TLShapeId): SpatialElement | undefined {
		return this.elementsInTree.get(id)
	}

	/**
	 * Dispose of the spatial index.
	 * Clears all data structures to prevent memory leaks.
	 */
	dispose(): void {
		this.clear()
	}
}
