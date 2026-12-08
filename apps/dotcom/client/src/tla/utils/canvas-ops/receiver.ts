import type { Editor, TLContent } from 'tldraw'
import { applyOps } from './ops'
import {
	AttributionSchema,
	OpsBatchSchema,
	OpsBatchWithoutInsertSchema,
	type ApplyOpsResult,
	type CanvasOp,
} from './schema'

/**
 * Applies canvas ops from an untrusted sender to `editor`. Input is validated before anything touches
 * the store: a batch that fails validation throws a ZodError without applying any op. The insert op
 * is for users with libraries, so it is off unless `insert` turns it on.
 */
export function createCanvasOpsReceiver(
	editor: Editor,
	{ insert = false }: { insert?: boolean } = {}
) {
	return {
		parseBatch(batch: unknown): CanvasOp[] {
			return (insert ? OpsBatchSchema : OpsBatchWithoutInsertSchema).parse(batch).ops
		},
		applyBatch(
			ops: CanvasOp[],
			attribution?: unknown,
			libraryItems?: ReadonlyMap<string, TLContent | Error>
		): ApplyOpsResult {
			return applyOps(editor, ops, AttributionSchema.parse(attribution ?? {}), libraryItems)
		},
	}
}
