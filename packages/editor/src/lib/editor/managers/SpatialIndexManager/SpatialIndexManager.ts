import {
	Computed,
	RESET_VALUE,
	computed,
	isUninitialized,
	unsafe__withoutCapture,
} from '@tldraw/state'
import { TLShapeId } from '@tldraw/tlschema'
import { Box } from '../../../primitives/Box'
import type { Editor } from '../../Editor'
import type { ShapesWithDirtyBounds } from './getShapesWithDirtyBounds'
import { RBushIndex, type SpatialElement } from './RBushIndex'
import { getShapeBoundsChangesSince } from './shapeBoundsChanges'

/**
 * Indexes page-space bounds in an R-tree for hit testing and culling. See
 * `getShapesWithDirtyBounds` for which geometry dependencies are tracked.
 *
 * @internal
 */
export class SpatialIndexManager {
	private readonly rbush = new RBushIndex()
	private readonly spatialIndexComputed: Computed<number>

	constructor(public readonly editor: Editor) {
		// Prop-only edits with unchanged bounds shouldn't invalidate spatial queries.
		this.spatialIndexComputed = computed<number>('spatialIndex', (prevEpoch, lastComputedEpoch) => {
			const changes = getShapeBoundsChangesSince(editor, prevEpoch, lastComputedEpoch)
			const epoch = isUninitialized(prevEpoch) ? 0 : prevEpoch
			if (!changes) return epoch

			// The change history already tracks dependencies for all affected shapes.
			const changed = unsafe__withoutCapture(() => this.update(changes))
			return changed ? epoch + 1 : epoch
		})
	}

	private update(changes: ShapesWithDirtyBounds | RESET_VALUE): boolean {
		const page = this.editor.getCurrentPageShapeIds()
		const removes: TLShapeId[] = []
		const upserts: SpatialElement[] = []

		if (changes === RESET_VALUE) {
			this.rbush.clear()
		} else {
			for (const id of changes.removed) {
				// A later diff may have re-added the shape. Check its final bounds below.
				if (!changes.dirty.has(id) && this.rbush.getElement(id)) removes.push(id)
			}
		}

		for (const id of changes === RESET_VALUE ? page : changes.dirty) {
			const previous = this.rbush.getElement(id)
			const bounds = page.has(id) ? this.editor.getShapePageBounds(id) : undefined
			if (!bounds?.isValid()) {
				if (previous) removes.push(id)
				continue
			}

			const { minX, minY, maxX, maxY } = bounds
			if (
				previous &&
				previous.minX === minX &&
				previous.minY === minY &&
				previous.maxX === maxX &&
				previous.maxY === maxY
			) {
				continue
			}
			upserts.push({ id, minX, minY, maxX, maxY })
		}

		if (!removes.length && !upserts.length) return changes === RESET_VALUE
		if (changes === RESET_VALUE) this.rbush.bulkLoad(upserts)
		else this.rbush.applyBatch(removes, upserts)
		return true
	}

	/**
	 * Get shape IDs within the given bounds.
	 * Optimized for viewport culling queries.
	 *
	 * Note: Results are unordered. If you need z-order, combine with sorted shapes:
	 * ```ts
	 * const candidates = editor.spatialIndex.getShapeIdsInsideBounds(bounds)
	 * const sorted = editor.getCurrentPageShapesSorted().filter(s => candidates.has(s.id))
	 * ```
	 *
	 * @param bounds - The bounds to search within
	 * @returns Unordered set of shape IDs within the bounds
	 *
	 * @public
	 */
	getShapeIdsInsideBounds(bounds: Box): Set<TLShapeId> {
		this.spatialIndexComputed.get()
		return this.rbush.search(bounds)
	}

	/**
	 * Get shape IDs at a point (with optional margin).
	 * Creates a small bounding box around the point and searches the spatial index.
	 *
	 * Note: Results are unordered. If you need z-order, combine with sorted shapes:
	 * ```ts
	 * const candidates = editor.spatialIndex.getShapeIdsAtPoint(point, margin)
	 * const sorted = editor.getCurrentPageShapesSorted().filter(s => candidates.has(s.id))
	 * ```
	 *
	 * @param point - The point to search at
	 * @param margin - The margin around the point to search (default: 0)
	 * @returns Unordered set of shape IDs that could potentially contain the point
	 *
	 * @public
	 */
	getShapeIdsAtPoint(point: { x: number; y: number }, margin = 0): Set<TLShapeId> {
		this.spatialIndexComputed.get()
		return this.rbush.search(new Box(point.x - margin, point.y - margin, margin * 2, margin * 2))
	}

	/**
	 * Dispose of the spatial index manager.
	 * Clears the R-tree to prevent memory leaks.
	 *
	 * @public
	 */
	dispose(): void {
		this.rbush.dispose()
	}
}
