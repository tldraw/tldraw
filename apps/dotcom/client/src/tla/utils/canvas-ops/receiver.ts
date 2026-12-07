import { parseLibraryItemContent } from '@tldraw/libraries'
import type { Editor, TLContent } from 'tldraw'
import { applyOps } from './ops'
import { AttributionSchema, OpsBatchSchema, type ApplyOpsResult } from './schema'

/**
 * Applies canvas ops from an untrusted sender to `editor`. Input is validated before anything touches
 * the store: a batch that fails validation throws a ZodError without applying any op.
 */
export function createCanvasOpsReceiver(editor: Editor) {
	return {
		applyBatch(batch: unknown, attribution?: unknown, libraryItems?: unknown): ApplyOpsResult {
			const { ops } = OpsBatchSchema.parse(batch)
			return applyOps(
				editor,
				ops,
				AttributionSchema.parse(attribution ?? {}),
				parseLibraryItems(libraryItems)
			)
		},
	}
}

function parseLibraryItems(value: unknown): Map<string, TLContent> {
	const items = new Map<string, TLContent>()
	if (!value || typeof value !== 'object') return items
	for (const [id, item] of Object.entries(value)) {
		items.set(id, parseLibraryItemContent(item).content)
	}
	return items
}
