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

// One item that doesn't parse fails only the ops that insert it.
function parseLibraryItems(value: unknown): Map<string, TLContent | Error> {
	const items = new Map<string, TLContent | Error>()
	if (!value || typeof value !== 'object') return items
	for (const [id, item] of Object.entries(value)) {
		try {
			items.set(id, parseLibraryItemContent(item).content)
		} catch (error) {
			items.set(id, error instanceof Error ? error : new Error(String(error)))
		}
	}
	return items
}
