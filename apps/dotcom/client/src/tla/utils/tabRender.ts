import {
	TAB_RENDER_MAX_EXPORT_TEXT_SHAPES,
	TAB_RENDER_TEXTLESS_SHAPES_PER_TEXT_SHAPE,
	TabRenderApplyOpsRequest,
	TabRenderDeclineReason,
	TabRenderLibraryExportRequest,
	TabRenderReadRequest,
	TabRenderReply,
	TabRenderRequest,
	TabRenderScreenshotRequest,
	TabRenderServerEvent,
	ThumbnailShapeMeasurement,
	findMcpPage,
	getBatchKeyMetaEntry,
	readMcpPage,
	toShapeMeasurements,
} from '@tldraw/dotcom-shared'
import { exportShapesForLibrary } from '@tldraw/libraries'
import {
	Editor,
	FileHelpers,
	TLArrowBinding,
	TLFontFace,
	TLPageId,
	TLShape,
	TLShapeId,
	fetch,
	sleep,
} from 'tldraw'
import { z } from 'zod'
import {
	getEdgeToEdgeFrame,
	getRequestedBounds,
	getRequestedShapeIds,
	measureShapeForMcp,
	renderThumbnailPng,
} from '../../utils/boardCapture'
import { loadLibraryItems, type LibraryItemContentLoader } from './canvas-ops/libraryItems'
import { createCanvasOpsReceiver } from './canvas-ops/receiver'
import { getInsertedItemIds } from './canvas-ops/schema'

// Answers MCP tool calls from this tab; see "Working in an open tab" and "Editing in an open tab" in
// browser-run-thumbnails.md.
//
// This runs in the tab someone may be drawing in. Reads leave the camera, the current page and the
// selection where they are, which is why a capture computes an export frame rather than borrowing the
// render page's zoom-to-fit. A job this tab can't do cheaply is declined rather than attempted: the
// agent can try again, and an answer that costs the user a dropped frame is worse than a slow one.

// Time budget per slice of a measure. Geometry is cached for the page in view, but a first measure of
// another page lays out all of its text, which on a big page is long enough to be felt.
const SLICE_MS = 8

// Well inside the worker's measure timeout: text measured against a fallback font is a slightly wrong
// answer, and no answer fails the call.
const FONT_WAIT_MS = 1_500

// An export can't be sliced: it renders every shape in one synchronous flush, on the main thread of a
// tab that may be in use, and nothing else answers a screenshot it declines. The flush is mostly
// embedding the computed styles of each text label, about 2.5ms a label on an M2, while a shape
// without text costs about a fiftieth of that. In a benchmark, 500 diagram shapes froze the tab for a
// second, and 4,000 freehand strokes for under a quarter of one. 200 labels is about half a second.
// The budget itself is TAB_RENDER_MAX_EXPORT_TEXT_SHAPES, shared so the worker can quote it.

// Longer than this since the job arrived and its answer may not reach the worker before the job's
// timeout. For a read that would be main thread time spent on nobody. For a write it's worse: the agent
// is told a timed-out batch may have landed, and may send it again. Counted from arrival rather than
// from the claim, so a tab that froze after claiming a write drops it when it wakes.
const MAX_QUEUE_MS = 5_000

// Enough for the model to see what to fix on a large batch, and well inside what the reply route takes.
const MAX_INVALID_OPS_DETAIL = 1_500

// One at a time, so an agent can't stack work up on the main thread, and so batches land in the order
// they came. Queued rather than declined: agents routinely ask for several things at once.
let workQueue: Promise<unknown> = Promise.resolve()

function enqueueWork(run: () => Promise<TabRenderReply>) {
	const result = workQueue.then(run)
	workQueue = result.catch(() => {})
	return result
}

// Sends the tab's edits now and resolves once the server has committed them. Edits normally go out on
// an animation frame, and a hidden tab gets none.
type FlushChanges = () => Promise<boolean>

export async function answerTabRender(
	editor: Editor | null,
	flushChanges: FlushChanges | null,
	fileId: string,
	{ jobId, request }: TabRenderServerEvent,
	libraries: LibraryItemContentLoader | null = null
) {
	const receivedAt = Date.now()
	const reply = (body: TabRenderReply) => postTabRenderReply(fileId, jobId, body)

	// A hidden tab applies what the server sends on an animation frame it never gets, so without this
	// it answers from a board that's behind everyone else's. The catch-up is synchronous; waiting on the
	// server to confirm this tab's own edits is only for writes.
	void flushChanges?.()
	const refusal = editor ? getRefusal(editor, request, flushChanges) : 'editor_not_ready'
	if (refusal || !editor) {
		await reply({ status: 'declined', reason: refusal ?? 'editor_not_ready' })
		return
	}

	// A write waits for the go-ahead: this tab may have been frozen and be waking up to a job the agent
	// gave up on, which would replay old ops.
	if (request.mode === 'apply_ops') {
		if (!(await reply({ status: 'accepted' }))) return
	} else {
		// Not awaited: the ack only has to arrive, and a read shouldn't wait on the round trip.
		void reply({ status: 'accepted' })
	}

	try {
		await reply(await doWork(editor, flushChanges, libraries, request, receivedAt))
	} catch (error) {
		console.error('Could not answer a tab render job', error)
		await reply({ status: 'declined', reason: 'failed' })
	}
}

function doWork(
	editor: Editor,
	flushChanges: FlushChanges | null,
	libraries: LibraryItemContentLoader | null,
	request: TabRenderRequest,
	receivedAt: number
) {
	switch (request.mode) {
		case 'read':
			return readPage(editor, request)
		case 'screenshot':
			return queueCapture(editor, flushChanges, request, receivedAt)
		case 'apply_ops':
			return queueApplyOps(editor, flushChanges, libraries, request, receivedAt)
		case 'user_state':
			return readUserState(editor)
		case 'library_export':
			return queueLibraryExport(editor, flushChanges, request, receivedAt)
	}
}

function queueLibraryExport(
	editor: Editor,
	flushChanges: FlushChanges | null,
	request: TabRenderLibraryExportRequest,
	receivedAt: number
) {
	return enqueueWork(async (): Promise<TabRenderReply> => {
		void flushChanges?.()
		const reason =
			Date.now() - receivedAt > MAX_QUEUE_MS ? 'busy' : getRefusal(editor, request, null)
		if (reason) return { status: 'declined', reason }

		const startedAt = performance.now()
		const { content, thumbnail } = await exportShapesForLibrary(
			editor,
			request.shapeIds as TLShapeId[]
		)
		// As for a screenshot: an export that gave up waiting resolves with an empty picture.
		if (performance.now() - startedAt >= editor.options.maxExportDelayMs) {
			return { status: 'declined', reason: 'export_timed_out' }
		}
		const [light, dark] = await Promise.all([toBase64(thumbnail.light), toBase64(thumbnail.dark)])
		return { status: 'library_exported', content, thumbnail: { light, dark } }
	})
}

async function toBase64(blob: Blob) {
	const dataUrl = await FileHelpers.blobToDataUrl(blob)
	return dataUrl.slice(dataUrl.indexOf(',') + 1)
}

async function readUserState(editor: Editor): Promise<TabRenderReply> {
	const page = editor.getCurrentPage()
	const { x, y, w, h } = editor.getViewportPageBounds()
	return {
		status: 'user_state',
		pageId: page.id,
		pageName: page.name,
		selectedShapeIds: editor.getSelectedShapeIds(),
		viewport: { x, y, w, h },
	}
}

function getApplyPageId(editor: Editor, page: TabRenderApplyOpsRequest['page']) {
	if (!page) return editor.getCurrentPageId()
	return page.kind === 'id' ? (page.id as TLPageId) : editor.getPages()[page.ordinal]?.id
}

function getRefusal(
	editor: Editor,
	request: TabRenderRequest,
	flushChanges: FlushChanges | null
): TabRenderDeclineReason | undefined {
	// A page this tab doesn't have is part of a read's answer: it says which pages there are.
	if (request.mode === 'read') return undefined
	if (request.mode === 'user_state') return undefined
	if (request.mode === 'library_export') {
		const ids = request.shapeIds as TLShapeId[]
		if (ids.length === 0 || ids.some((id) => !editor.getShape(id))) return 'shapes_missing'
		// The export draws from the current page, as a screenshot does.
		const pageId = editor.getCurrentPageId()
		if (ids.some((id) => editor.getAncestorPageId(id) !== pageId)) return 'page_not_current'
		if (isTooCostlyToExport(editor, ids)) return 'too_many_shapes'
		return editor.inputs.getIsDragging() ? 'busy' : undefined
	}
	if (request.mode === 'apply_ops') {
		if (editor.getIsReadonly()) return 'read_only'
		// Without a way to send them now, a hidden tab's edits wait for an animation frame it never
		// gets, so a batch could report success and be lost if the tab closed first.
		if (!flushChanges && document.visibilityState !== 'visible') return 'tab_hidden'
		const pageId = getApplyPageId(editor, request.page)
		if (!pageId || !editor.getPage(pageId)) return 'page_missing'
		// Ops place shapes on the page in view, so a batch meant for another page would land on the
		// wrong one, and moving the user there to apply it is not an option.
		if (editor.getCurrentPageId() !== pageId) return 'page_not_current'
		// Cancelling a drag rolls back to where it began, which would take the batch with it.
		return editor.inputs.getIsDragging() ? 'busy' : undefined
	}

	const pageId = request.pageId as TLPageId
	if (!editor.getPage(pageId)) return 'page_missing'

	// The export draws from the current page's rendering shapes, and switching a user's page underneath
	// them to take a picture is not an option.
	if (editor.getCurrentPageId() !== pageId) return 'page_not_current'
	const ids = getRequestedShapeIds(editor, request.shapeIds)
	if (ids.length === 0) return 'shapes_missing'
	if (isTooCostlyToExport(editor, ids)) return 'too_many_shapes'
	if (editor.inputs.getIsDragging()) return 'busy'
	return undefined
}

function isTooCostlyToExport(editor: Editor, ids: TLShapeId[]) {
	let textShapes = 0
	for (const id of editor.getShapeAndDescendantIds(ids)) {
		const shape = editor.getShape(id)
		if (!shape) continue
		textShapes += editor.getShapeUtil(shape).getText(shape)?.trim()
			? 1
			: 1 / TAB_RENDER_TEXTLESS_SHAPES_PER_TEXT_SHAPE
		if (textShapes > TAB_RENDER_MAX_EXPORT_TEXT_SHAPES) return true
	}
	return false
}

// Checked again at the front of the queue, because the page, the shapes and the user's drag can all
// have moved on while it waited.
function queueCapture(
	editor: Editor,
	flushChanges: FlushChanges | null,
	request: TabRenderScreenshotRequest,
	receivedAt: number
) {
	return enqueueWork(async () => {
		void flushChanges?.()
		const reason =
			Date.now() - receivedAt > MAX_QUEUE_MS ? 'busy' : getRefusal(editor, request, null)
		return reason ? { status: 'declined', reason } : capturePage(editor, request)
	})
}

function queueApplyOps(
	editor: Editor,
	flushChanges: FlushChanges | null,
	libraries: LibraryItemContentLoader | null,
	request: TabRenderApplyOpsRequest,
	receivedAt: number
) {
	return enqueueWork(async (): Promise<TabRenderReply> => {
		if (Date.now() - receivedAt > MAX_QUEUE_MS) return { status: 'declined', reason: 'busy' }
		// Waited on, unlike a read's catch-up: the batch must not land on top of this tab's own unsent
		// edits from before, or report them as its own if the server refuses them.
		const flushed = flushChanges ? await flushChanges() : true
		// A resend comes only to the tab that took the first attempt, the one place an unconfirmed copy
		// can be. The key is in this store if that copy is here or already on the server, and missing if
		// this tab lost it, by a reload or a refused push, in which case nothing can land it any more.
		const { batchKey, userId } = request.attribution
		if (
			batchKey &&
			Object.hasOwn(editor.getDocumentSettings().meta, getBatchKeyMetaEntry(userId, batchKey))
		) {
			return { status: 'declined', reason: flushed ? 'already_applied' : 'unconfirmed' }
		}
		if (!flushed) return { status: 'declined', reason: 'failed' }
		// Again, because the flush can take long enough for the worker to have given up.
		if (Date.now() - receivedAt > MAX_QUEUE_MS) return { status: 'declined', reason: 'busy' }
		const reason = getRefusal(editor, request, flushChanges)
		if (reason) return { status: 'declined', reason }
		const receiver = createCanvasOpsReceiver(editor, { insert: libraries !== null })
		let result
		try {
			const ops = receiver.parseBatch({ ops: request.ops })
			const itemIds = getInsertedItemIds(ops)
			let libraryItems
			if (libraries && itemIds.length) {
				libraryItems = await loadLibraryItems(libraries, itemIds)
				// The user can edit while the items load: those edits must not go out as the batch's.
				if (flushChanges && !(await flushChanges())) return { status: 'declined', reason: 'failed' }
				if (Date.now() - receivedAt > MAX_QUEUE_MS) return { status: 'declined', reason: 'busy' }
			}
			result = receiver.applyBatch(ops, request.attribution, libraryItems)
		} catch (error) {
			if (error instanceof z.ZodError) {
				return {
					status: 'declined',
					reason: 'invalid_ops',
					detail: z.prettifyError(error).slice(0, MAX_INVALID_OPS_DETAIL),
				}
			}
			// Validation passed, so some of the ops may have run before this.
			// Calling it a plain failure would have the agent send the batch again.
			console.error('A batch of ops failed partway', error)
			return { status: 'declined', reason: 'apply_failed' }
		}
		// Before the wait below, during which the user can switch pages.
		const page = editor.getCurrentPage()
		// Applied here isn't applied for anyone else until the server commits it. If it doesn't, the
		// edits may still land when the tab reconnects, so the agent must check before resending.
		if (flushChanges && !(await flushChanges())) {
			return { status: 'declined', reason: 'unconfirmed' }
		}
		return { status: 'applied', pageId: page.id, pageName: page.name, result: { ...result } }
	})
}

async function forEachInSlices<T>(items: T[], visit: (item: T) => void) {
	let sliceStart = performance.now()
	for (const item of items) {
		if (performance.now() - sliceStart > SLICE_MS) {
			await yieldToMainThread()
			sliceStart = performance.now()
		}
		visit(item)
	}
}

async function readPage(editor: Editor, request: TabRenderReadRequest): Promise<TabRenderReply> {
	const lookup = findMcpPage(editor.getPages(), request.page)
	if (!lookup.ok)
		return { status: 'page_not_found', reason: lookup.reason, pageCount: lookup.pageCount }

	const pageId = lookup.page.id as TLPageId
	const ids = [...editor.getPageShapeIds(pageId)]
	const measurements = await measureShapes(editor, ids)
	const read = readMeasuredPage(editor, lookup.page, ids, measurements, request.clusterIds)
	return { status: 'page_read', read }
}

/** Clusters a page from shapes that are already measured. Synchronous, so a reactive view can run it. */
export function readMeasuredPage(
	editor: Editor,
	page: { id: string; name: string },
	ids: TLShapeId[],
	measurements: Record<string, ThumbnailShapeMeasurement>,
	clusterIds: readonly string[]
) {
	const shapes: TLShape[] = []
	const bindings: TLArrowBinding[] = []
	for (const id of ids) {
		const shape = editor.getShape(id)
		if (!shape) continue
		shapes.push(shape)
		if (shape.type === 'arrow')
			bindings.push(...editor.getBindingsFromShape<TLArrowBinding>(id, 'arrow'))
	}

	// Clustering runs in one go rather than in slices. It is capped by MAX_CLUSTERING_ATOMS, and it is
	// the caller's own tab that pays for it, where it used to block everyone on the board.
	return readMcpPage({
		pageId: page.id,
		pageName: page.name,
		shapes,
		bindings,
		measurements: toShapeMeasurements(measurements),
		clusterIds,
	})
}

async function measureShapes(editor: Editor, ids: TLShapeId[]) {
	// The editor only loads fonts for the page it's on, and an agent can ask about any of them.
	// Autosizing text has no correct size until its real font has loaded.
	const fonts = new Set<TLFontFace>()
	await forEachInSlices(ids, (id) => {
		for (const font of editor.fonts.getShapeFontFaces(id)) fonts.add(font)
	})
	await Promise.race([
		Promise.allSettled([...fonts].map((font) => editor.fonts.ensureFontIsLoaded(font))),
		sleep(FONT_WAIT_MS),
	])

	const measured: Record<string, ThumbnailShapeMeasurement> = {}
	await forEachInSlices(ids, (id) => {
		const measurement = measureShapeForMcp(editor, id)
		if (measurement) measured[id] = measurement
	})
	return measured
}

async function capturePage(
	editor: Editor,
	request: TabRenderScreenshotRequest
): Promise<TabRenderReply> {
	const { theme, width, height } = request
	const ids = getRequestedShapeIds(editor, request.shapeIds)
	const { bounds, scale } = getEdgeToEdgeFrame(getRequestedBounds(editor, ids), width, height)

	const startedAt = performance.now()
	const blob = await renderThumbnailPng(editor, ids, { theme, width, height, bounds, scale })
	// An export that outlives this delay gives up on the shapes it was waiting for, such as a slow
	// image, and resolves anyway with a valid PNG of an empty canvas, which the agent would take for a
	// picture of the board. Nothing in the result gives that away, so the clock has to.
	if (performance.now() - startedAt >= editor.options.maxExportDelayMs) {
		return { status: 'declined', reason: 'export_timed_out' }
	}
	return { status: 'captured', base64: await toBase64(blob) }
}

// Not setTimeout: a hidden tab clamps those to once a second, which would turn a slice loop into a
// timeout. Message tasks aren't throttled.
function yieldToMainThread() {
	return new Promise<void>((resolve) => {
		const { port1, port2 } = new MessageChannel()
		port1.onmessage = () => {
			port1.close()
			resolve()
		}
		port2.postMessage(null)
	})
}

// A lost reply needs no handling: the worker times out and tells the agent. Whether the worker took
// the reply is what a write checks before it applies anything. The job id is all the route checks; see
// postTabRenderReply in the sync worker.
async function postTabRenderReply(fileId: string, jobId: string, reply: TabRenderReply) {
	try {
		const response = await fetch(`/api/app/file/${fileId}/tab-render/${jobId}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(reply),
		})
		return response.ok
	} catch (error) {
		console.error('Could not send a tab render reply', error)
		return false
	}
}
