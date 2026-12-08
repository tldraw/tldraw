import {
	LibraryItemRecordType,
	LibraryNotFoundError,
	parseLibraryItemContent,
	type TLLibraryItemContent,
	type TLLibraryItemId,
} from '@tldraw/libraries'
import type { Editor, TLContent } from 'tldraw'
import { applyOps, LibraryItemUnavailableError } from './ops'
import {
	AttributionSchema,
	OpsBatchSchema,
	OpsBatchWithoutInsertSchema,
	type ApplyOpsResult,
	type CanvasOp,
} from './schema'

/** Loads a library item's stored content, checking the user can read it, as the libraries panel does. */
export interface LibraryItemContentLoader {
	getItemContent(itemId: TLLibraryItemId): Promise<TLLibraryItemContent>
}

/**
 * Applies canvas ops from an untrusted sender to `editor`. Input is validated before anything touches
 * the store: a batch that fails validation throws a ZodError without applying any op. Without
 * `libraries`, the user has no insert op.
 */
export function createCanvasOpsReceiver(
	editor: Editor,
	libraries: LibraryItemContentLoader | null
) {
	return {
		parseBatch(batch: unknown): CanvasOp[] {
			return (libraries ? OpsBatchSchema : OpsBatchWithoutInsertSchema).parse(batch).ops
		},
		async loadLibraryItems(ids: string[]) {
			return libraries ? loadLibraryItems(libraries, ids) : new Map<string, TLContent | Error>()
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

// An item that can't be found or read is left out, and one that doesn't parse is kept as its error:
// either fails only the ops that insert it.
async function loadLibraryItems(libraries: LibraryItemContentLoader, ids: string[]) {
	const items = new Map<string, TLContent | Error>()
	await Promise.all(
		ids.map(async (id) => {
			let stored
			try {
				stored = await libraries.getItemContent(LibraryItemRecordType.createId(id))
			} catch (error) {
				if (!(error instanceof LibraryNotFoundError))
					items.set(id, new LibraryItemUnavailableError())
				return
			}
			try {
				items.set(id, parseLibraryItemContent(stored).content)
			} catch (error) {
				items.set(id, error instanceof Error ? error : new Error(String(error)))
			}
		})
	)
	return items
}
