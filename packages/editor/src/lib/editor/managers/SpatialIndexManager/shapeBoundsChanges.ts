import {
	Computed,
	RESET_VALUE,
	computed,
	isUninitialized,
	unsafe__withoutCapture,
	withDiff,
} from '@tldraw/state'
import type { TLShapeId } from '@tldraw/tlschema'
import { WeakCache } from '@tldraw/utils'
import type { Editor } from '../../Editor'
import { ShapesWithDirtyBounds, getShapesWithDirtyBounds } from './getShapesWithDirtyBounds'

// A single edit can affect thousands of descendants. Bound the retained sets and
// let readers that fall behind rebuild from the current page.
const HISTORY_LENGTH = 16

const trackers = new WeakCache<Editor, Computed<unknown[], ShapesWithDirtyBounds>>()

function createTracker(editor: Editor) {
	const shapeHistory = editor.store.query.filterHistory('shape')
	const bindingHistory = editor.store.query.filterHistory('binding')

	return computed<unknown[], ShapesWithDirtyBounds>(
		'shapeBoundsChanges',
		(prevRebuildKey, lastComputedEpoch) => {
			const shapeDiff = shapeHistory.getDiffSince(lastComputedEpoch)
			const bindingDiff = bindingHistory.getDiffSince(lastComputedEpoch)
			// A theme or font change can resize shapes without a record diff.
			const rebuildKey = [
				editor.getCurrentPageId(),
				editor.getCurrentTheme(),
				editor.fonts.getFontLoadEpoch(),
			]

			if (
				isUninitialized(prevRebuildKey) ||
				shapeDiff === RESET_VALUE ||
				bindingDiff === RESET_VALUE ||
				rebuildKey.some((value, i) => value !== prevRebuildKey[i])
			) {
				// A new value without a diff clears the history, which readers see as RESET_VALUE.
				return rebuildKey
			}

			if (shapeDiff.length === 0 && bindingDiff.length === 0) return prevRebuildKey

			// Expand once for all readers without subscribing to each visited shape.
			const changes = unsafe__withoutCapture(() =>
				getShapesWithDirtyBounds(editor, shapeDiff, bindingDiff)
			)
			return withDiff(rebuildKey, changes)
		},
		{ historyLength: HISTORY_LENGTH }
	)
}

/**
 * Pass the reader's previous value and epoch so each cache can catch up independently.
 * Rebuild on RESET_VALUE and leave the cache alone on undefined. The sets are shared.
 *
 * @internal
 */
export function getShapeBoundsChangesSince(
	editor: Editor,
	prevValue: unknown,
	lastComputedEpoch: number
): ShapesWithDirtyBounds | RESET_VALUE | undefined {
	const diffs = trackers.get(editor, createTracker).getDiffSince(lastComputedEpoch)
	if (isUninitialized(prevValue) || diffs === RESET_VALUE) return RESET_VALUE
	if (diffs.length === 0) return undefined
	if (diffs.length === 1) return diffs[0]

	const dirty = new Set<TLShapeId>()
	const removed = new Set<TLShapeId>()
	for (const changes of diffs) {
		for (const id of changes.dirty) dirty.add(id)
		for (const id of changes.removed) removed.add(id)
	}
	return { dirty, removed }
}
