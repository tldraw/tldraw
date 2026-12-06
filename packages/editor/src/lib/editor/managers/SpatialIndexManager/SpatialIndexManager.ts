import {
	Computed,
	RESET_VALUE,
	computed,
	isUninitialized,
	unsafe__withoutCapture,
} from '@tldraw/state'
import { TLPageId, TLShapeId } from '@tldraw/tlschema'
import { Box } from '../../../primitives/Box'
import type { Editor } from '../../Editor'
import { getShapesWithDirtyBounds, type ShapesWithDirtyBounds } from './getShapesWithDirtyBounds'
import { RBushIndex, type SpatialElement } from './RBushIndex'

/**
 * Indexes page-space bounds in an R-tree for hit testing and culling. See
 * `getShapesWithDirtyBounds` for which geometry dependencies are tracked.
 *
 * @internal
 */
export class SpatialIndexManager {
	private rbush: RBushIndex
	private spatialIndexComputed: Computed<number>
	private lastPageId: TLPageId | null = null
	private lastFontLoadEpoch = -1

	// Bumps only when the rbush content may have changed. Consumers subscribe
	// via the computed; a stable epoch lets prop-only diffs skip downstream
	// invalidations.
	private _boundsEpoch = 0

	constructor(public readonly editor: Editor) {
		this.rbush = new RBushIndex()
		this.spatialIndexComputed = this.createSpatialIndexComputed()
	}

	private createSpatialIndexComputed() {
		const shapeHistory = this.editor.store.query.filterHistory('shape')
		// Binding changes can move a shape's derived bounds (e.g. creating or
		// deleting an arrow binding relocates the arrow's body) without
		// touching any shape record, so they must also invalidate the index.
		const bindingHistory = this.editor.store.query.filterHistory('binding')

		return computed<number>('spatialIndex', (_prevValue, lastComputedEpoch) => {
			// These four reads are the computed's only tracked dependencies: shape
			// and binding record changes, plus font loads (measured text resizes
			// when its font swaps in). Theme changes that resize shapes without a
			// record diff (e.g. `updateTheme({ fontSize })`) are not tracked, so
			// the index stays stale for those until the next rebuild.
			// The rebuild/update paths below run without capture to avoid
			// registering a dependency per checked shape on every update (and
			// ~page-size dependencies on every rebuild).
			const shapeDiff = shapeHistory.getDiffSince(lastComputedEpoch)
			const bindingDiff = bindingHistory.getDiffSince(lastComputedEpoch)
			const currentPageId = this.editor.getCurrentPageId()
			const fontLoadEpoch = this.editor.fonts.getFontLoadEpoch()

			if (
				isUninitialized(_prevValue) ||
				shapeDiff === RESET_VALUE ||
				bindingDiff === RESET_VALUE ||
				this.lastPageId !== currentPageId ||
				// Which shapes a font load resizes isn't known without visiting
				// every shape, so rebuild; loads are rare and bounded by the
				// number of distinct fonts.
				this.lastFontLoadEpoch !== fontLoadEpoch
			) {
				this.lastPageId = currentPageId
				this.lastFontLoadEpoch = fontLoadEpoch
				unsafe__withoutCapture(() => this.update(RESET_VALUE))
				return ++this._boundsEpoch
			}

			if (shapeDiff.length === 0 && bindingDiff.length === 0) return this._boundsEpoch

			const changed = unsafe__withoutCapture(() =>
				this.update(getShapesWithDirtyBounds(this.editor, shapeDiff, bindingDiff))
			)
			if (changed) this._boundsEpoch++
			return this._boundsEpoch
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
		this.lastPageId = null
	}
}
