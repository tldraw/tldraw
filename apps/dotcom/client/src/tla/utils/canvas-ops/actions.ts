import { getBatchKeyMetaEntry } from '@tldraw/dotcom-shared'
import { structuredClone } from '@tldraw/utils'
import {
	areAnglesCompatible,
	Box,
	createBindingId,
	createShapeId,
	DefaultFontFamilies,
	Editor,
	getArrowInfo,
	TLArrowBinding,
	TLArrowShape,
	TLGeoShape,
	TLNoteShape,
	TLShape,
	TLShapeId,
	TLShapePartial,
	TLTextShape,
	toRichText,
	uniqueId,
} from 'tldraw'
import { pathGeometry } from './pathGeometry'
import type { AgentShapeMeta, ArrowTerminal, Attribution, CanvasAction, CanvasSize } from './schema'

/** Turn a sender-provided id (e.g. "brain-label") into a tldraw shape id. */
export function toShapeId(id: string): TLShapeId {
	return id.startsWith('shape:') ? (id as TLShapeId) : createShapeId(id)
}

/** Strip the `shape:` prefix; senders work in short ids. */
export function fromShapeId(id: TLShapeId): string {
	return id.replace(/^shape:/, '')
}

export interface ShapeSummary {
	id: string
	type: string
	x: number
	y: number
	w: number
	h: number
	text?: string
	geo?: string
	color?: string
	/** For arrows: where each end actually is, in page coordinates. */
	arrowEnds?: { start: { x: number; y: number }; end: { x: number; y: number } }
}

/** Page-space summaries of the current page's shapes, used to resolve text and description refs. */
export function describeShapes(editor: Editor): ShapeSummary[] {
	const summaries: ShapeSummary[] = []
	for (const shape of editor.getCurrentPageShapesSorted()) {
		const bounds = editor.getShapePageBounds(shape)
		if (!bounds) continue
		const summary: ShapeSummary = {
			id: fromShapeId(shape.id),
			type: shape.type,
			x: Math.round(bounds.x),
			y: Math.round(bounds.y),
			w: Math.round(bounds.w),
			h: Math.round(bounds.h),
		}
		const text = editor.getShapeUtil(shape).getText(shape)
		if (text) summary.text = text
		const props = shape.props as { geo?: string; color?: string }
		if (props.geo) summary.geo = props.geo
		if (props.color) summary.color = props.color
		if (shape.type === 'arrow') {
			const info = getArrowInfo(editor, shape as TLArrowShape)
			const transform = editor.getShapePageTransform(shape)
			if (info && transform) {
				const start = transform.applyToPoint(info.start.point)
				const end = transform.applyToPoint(info.end.point)
				summary.arrowEnds = {
					start: { x: Math.round(start.x), y: Math.round(start.y) },
					end: { x: Math.round(end.x), y: Math.round(end.y) },
				}
			}
		}
		summaries.push(summary)
	}
	return summaries
}

/** tldraw's geo label font sizes (theme units); default-shape-constants are not exported. */
const LABEL_FONT_SIZES: Record<CanvasSize, number> = { s: 1.125, m: 1.375, l: 1.625, xl: 2 }
export const LABEL_PADDING = 16

/** Measure a geo label at `size` (one line) with the editor's text measurer. */
export function measureLabel(
	editor: Editor,
	text: string,
	size: CanvasSize,
	font = 'draw'
): { w: number; h: number } {
	const measured = editor.textMeasure.measureText(text, {
		fontFamily:
			DefaultFontFamilies[font as keyof typeof DefaultFontFamilies] ?? DefaultFontFamilies.draw,
		fontSize: LABEL_FONT_SIZES[size] * 16,
		lineHeight: 1.35,
		fontWeight: 'normal',
		fontStyle: 'normal',
		maxWidth: null,
		padding: '0px',
	})
	return { w: measured.w, h: measured.h }
}

function resolveTerminal(
	editor: Editor,
	terminal: ArrowTerminal
): { point: { x: number; y: number }; shapeId?: TLShapeId } {
	if ('shapeId' in terminal) {
		const id = toShapeId(terminal.shapeId)
		const bounds = editor.getShapePageBounds(id)
		if (!bounds) throw new Error(`Unknown shape "${terminal.shapeId}"`)
		return { point: bounds.center, shapeId: id }
	}
	return { point: { x: terminal.x, y: terminal.y } }
}

export interface BatchJournal {
	stamp: AgentShapeMeta
	created: TLShapeId[]
}

/**
 * Shapes one run (one `runId`) created on this editor, in order, across batches; backs `{ created }`
 * refs. Scoped per run so `{ created: 'all' }` never reaches another agent's shapes.
 */
export interface RunMemory {
	created: TLShapeId[]
}
const runMemories = new WeakMap<Editor, Map<string, RunMemory>>()
function runMemory(editor: Editor, runId?: string): RunMemory {
	// A batch that names no run remembers nothing past itself, and isn't kept.
	if (!runId) return { created: [] }
	let byRun = runMemories.get(editor)
	if (!byRun) runMemories.set(editor, (byRun = new Map()))
	let memory = byRun.get(runId)
	if (!memory) byRun.set(runId, (memory = { created: [] }))
	return memory
}

/**
 * Every style prop of a shape type at tldraw's own default. createShape fills any style prop a
 * caller leaves out from the user's last-used styles, so without this an agent's shapes would
 * change with whatever the user last picked in the style panel.
 */
function defaultStyles<T extends TLShape>(editor: Editor, type: T['type']): Partial<T['props']> {
	const props: Record<string, unknown> = {}
	for (const [style, key] of editor.styleProps[type] ?? []) props[key] = style.defaultValue
	return props as Partial<T['props']>
}

/** The fields an op was given; a key set to undefined would overwrite the default with nothing. */
function given<T extends object>(fields: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
	return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as never
}

function applyAction(
	editor: Editor,
	action: CanvasAction,
	journal: BatchJournal,
	createdIds: string[]
) {
	// Spread into a fresh object literal so it satisfies tldraw's JsonObject meta type.
	const meta = { agent: { ...journal.stamp } }
	const created = (id: TLShapeId) => {
		// createShape returns quietly at the page's shape limit, which would report a shape that isn't there.
		if (!editor.getShape(id)) throw new Error('The shape could not be created')
		journal.created.push(id)
		createdIds.push(fromShapeId(id))
	}
	const newId = (id: string | undefined) => {
		const shapeId = id ? toShapeId(id) : createShapeId()
		if (id && editor.getShape(shapeId))
			throw new Error(`Shape "${fromShapeId(shapeId)}" already exists; use a new id`)
		return shapeId
	}

	switch (action.type) {
		case 'create_path': {
			if (!action.closed && action.fill && action.fill !== 'none')
				throw new Error('Only closed paths can be filled')
			const geometry = pathGeometry(action.points, action.closed, action.smooth)
			const id = newId(action.id)
			editor.createShape({
				...geometry,
				id,
				meta,
				props: {
					...defaultStyles(editor, geometry.type),
					...geometry.props,
					...given({
						color: action.color,
						size: action.size,
						dash: action.dash,
						fill: geometry.type === 'draw' ? action.fill : undefined,
					}),
				},
			} as TLShapePartial)
			created(id)
			return
		}
		case 'duplicate_shape': {
			const source = editor.getShape(toShapeId(action.shapeId))
			if (!source) throw new Error(`Unknown shape "${action.shapeId}"`)
			if (
				source.parentId !== editor.getCurrentPageId() ||
				!['geo', 'text', 'note', 'line', 'draw'].includes(source.type)
			) {
				throw new Error(
					'duplicate supports only top-level boxes, text, notes, lines, and drawings; not groups or arrows'
				)
			}
			if (action.text !== undefined && !('richText' in source.props))
				throw new Error('This shape cannot contain a text label')
			const id = newId(action.id)
			const { index: _index, ...copy } = structuredClone(source)
			delete copy.meta.agentEdit
			editor.createShape({
				...copy,
				id,
				x: action.x,
				y: action.y,
				meta: { ...copy.meta, ...meta },
				props: {
					...copy.props,
					...(action.text !== undefined ? { richText: toRichText(action.text) } : {}),
				},
			} as TLShapePartial)
			created(id)
			return
		}
		case 'create_text': {
			const id = newId(action.id)
			editor.createShape<TLTextShape>({
				id,
				type: 'text',
				x: action.x,
				y: action.y,
				meta,
				props: {
					...defaultStyles<TLTextShape>(editor, 'text'),
					...given({
						color: action.color,
						size: action.size,
						font: action.font,
						textAlign: action.textAlign,
					}),
					richText: toRichText(action.text),
					autoSize: true,
				},
			})
			created(id)
			return
		}
		case 'create_shape': {
			const id = newId(action.id)
			editor.createShape<TLGeoShape>({
				id,
				type: 'geo',
				x: action.x,
				y: action.y,
				meta,
				props: {
					...defaultStyles<TLGeoShape>(editor, 'geo'),
					...given({
						geo: action.geo,
						color: action.color,
						fill: action.fill,
						dash: action.dash,
						size: action.size,
						font: action.font,
						align: action.textAlign ?? action.align,
						verticalAlign: action.verticalAlign,
					}),
					w: Math.max(1, action.w),
					h: Math.max(1, action.h),
					richText: toRichText(action.text ?? ''),
				},
			})
			created(id)
			return
		}
		case 'create_note': {
			const id = newId(action.id)
			editor.createShape<TLNoteShape>({
				id,
				type: 'note',
				x: action.x,
				y: action.y,
				meta,
				props: {
					...defaultStyles<TLNoteShape>(editor, 'note'),
					...given({
						color: action.color,
						font: action.font,
						align: action.textAlign,
						verticalAlign: action.verticalAlign,
					}),
					richText: toRichText(action.text),
				},
			})
			created(id)
			return
		}
		case 'create_arrow': {
			const id = newId(action.id)
			const from = resolveTerminal(editor, action.from)
			const to = resolveTerminal(editor, action.to)
			// The arrow's origin is the start point; `start`/`end` are relative to it.
			editor.createShape<TLArrowShape>({
				id,
				type: 'arrow',
				x: from.point.x,
				y: from.point.y,
				meta,
				props: {
					start: { x: 0, y: 0 },
					...defaultStyles<TLArrowShape>(editor, 'arrow'),
					...given({ color: action.color, dash: action.dash }),
					end: { x: to.point.x - from.point.x, y: to.point.y - from.point.y },
					richText: toRichText(action.text ?? ''),
				},
			})
			const bindings: Array<Omit<TLArrowBinding, 'meta'>> = []
			for (const [terminal, target] of [
				['start', from],
				['end', to],
			] as const) {
				if (!target.shapeId) continue
				bindings.push({
					id: createBindingId(),
					typeName: 'binding',
					type: 'arrow',
					fromId: id,
					toId: target.shapeId,
					props: {
						terminal,
						normalizedAnchor: { x: 0.5, y: 0.5 },
						isExact: false,
						isPrecise: false,
						snap: 'none',
					},
				})
			}
			if (bindings.length) editor.createBindings(bindings)
			created(id)
			return
		}
		case 'update_shape': {
			const id = toShapeId(action.shapeId)
			const shape = editor.getShape(id)
			if (!shape) throw new Error(`Unknown shape "${action.shapeId}"`)
			assertUnlocked(editor, shape)
			const partial: TLShapePartial<TLShape> = { id, type: shape.type }
			if (action.x !== undefined) partial.x = action.x
			if (action.y !== undefined) partial.y = action.y
			const props: Record<string, unknown> = {}
			const current = shape.props as Record<string, unknown>
			if (action.w !== undefined && 'w' in current && shape.type !== 'text') {
				props.w = Math.max(1, action.w)
			}
			if (action.h !== undefined && 'h' in current) props.h = Math.max(1, action.h)
			if (
				shape.type === 'geo' &&
				(action.w !== undefined || action.h !== undefined) &&
				(current.growY as number) > 0
			) {
				props.growY = 0
			}
			// Notes and auto-sized text store their footprint as a uniform scale, not w/h.
			if (
				(shape.type === 'note' || shape.type === 'text') &&
				(action.w !== undefined || action.h !== undefined)
			) {
				const bounds = editor.getShapeGeometry(shape).bounds
				const ratios = [
					action.w === undefined ? Infinity : action.w / bounds.w,
					action.h === undefined ? Infinity : action.h / bounds.h,
				]
				props.scale = (current.scale as number) * Math.max(0.01, Math.min(...ratios))
			}
			// A frame's label is its plain-text name. Skipping text a shape cannot hold would still stamp
			// agentEdit and report the rename as done.
			if (action.text !== undefined) {
				if ('richText' in current) props.richText = toRichText(action.text)
				else if (shape.type === 'frame') props.name = action.text
				else throw new Error('This shape cannot contain a text label')
			}
			if (action.color !== undefined && 'color' in current) {
				props.color = action.color
			}
			if (action.fill !== undefined && 'fill' in current) props.fill = action.fill
			if (action.dash !== undefined && 'dash' in current) props.dash = action.dash
			if (action.size !== undefined && 'size' in current) props.size = action.size
			if (action.font !== undefined && 'font' in current) props.font = action.font
			// Text shapes call it textAlign; geo shapes and notes call it align.
			if (action.textAlign !== undefined) {
				if ('textAlign' in current) props.textAlign = action.textAlign
				else if ('align' in current) props.align = action.textAlign
			}
			if (action.verticalAlign !== undefined && 'verticalAlign' in current) {
				props.verticalAlign = action.verticalAlign
			}
			if (Object.keys(props).length) partial.props = props as never
			// Lines and strokes have no w/h props: their shape utils scale the points instead. Applied
			// now rather than through `partial`, so x and y in the same action land after it.
			if (
				(shape.type === 'line' || shape.type === 'draw' || shape.type === 'highlight') &&
				(action.w !== undefined || action.h !== undefined)
			) {
				const ratio = (target: number | undefined, actual: number) =>
					target === undefined || actual < 1 ? 1 : Math.max(1, target) / actual
				// Off the page axes, a stretch along them would skew the shape, and resizeShape instead
				// scales it by the smaller ratio and slides it: growing one side moved it at its old size.
				const even = isRotatedOffPageAxes(editor, id)
				if (even && action.w !== undefined && action.h !== undefined) {
					const bounds = editor.getShapePageBounds(id)!
					const [x, y] = [ratio(action.w, bounds.w), ratio(action.h, bounds.h)]
					if (Math.abs(x - y) > 0.02 * Math.max(x, y)) {
						throw new Error(
							`Shape "${action.shapeId}" is rotated, so it can only be scaled evenly: give w or h alone, or both in its current proportions (${Math.round(bounds.w)}x${Math.round(bounds.h)})`
						)
					}
				}
				const scaleTowards = () => {
					const bounds = editor.getShapePageBounds(id)!
					const x = ratio(action.w, bounds.w)
					const y = ratio(action.h, bounds.h)
					const k = action.w !== undefined ? x : y
					editor.resizeShape(
						id,
						even ? { x: k, y: k } : { x, y },
						// The ratios are in page axes, which a rotated shape's own axes are not.
						{ scaleOrigin: { x: bounds.x, y: bounds.y }, scaleAxisRotation: 0 }
					)
				}
				// Stroke width is in the bounds but doesn't scale, so one pass misses; a second closes
				// most of the gap.
				scaleTowards()
				scaleTowards()
			}
			// New shapes are moved into place after creation; stamping that move would mark every new
			// shape as edited.
			if (!journal.created.includes(id)) {
				partial.meta = { ...shape.meta, agentEdit: { ...journal.stamp } }
			}
			editor.updateShape(partial)
			return
		}
		case 'delete_shapes': {
			const shapes = action.shapeIds.map((id) => editor.getShape(toShapeId(id))).filter((s) => !!s)
			for (const shape of shapes) assertUnlocked(editor, shape)
			if (shapes.length) editor.deleteShapes(shapes)
			return
		}
		case 'put_content': {
			// Put far from anything first: pasting at a point puts the content inside the frame
			// there, and an agent's top-left `x, y` says where it goes, not what it goes into.
			const { added } = editor.store.extractingChanges(() => {
				editor.putContentOntoCurrentPage(action.content, {
					point: { x: action.x, y: action.y - PUT_CONTENT_OFFSET },
					select: false,
				})
			})
			const shapes = Object.values(added).filter((r): r is TLShape => r.typeName === 'shape')
			if (shapes.length === 0) throw new Error('The item could not be placed')
			const addedIds = new Set<string>(shapes.map((shape) => shape.id))
			const roots = shapes.filter((shape) => !addedIds.has(shape.parentId))
			const bounds = Box.Common(roots.map((shape) => editor.getShapePageBounds(shape.id)!))
			const dx = action.x - bounds.x
			const dy = action.y - bounds.y
			editor.updateShapes(
				shapes.map((shape) => {
					const root = !addedIds.has(shape.parentId)
					return {
						id: shape.id,
						type: shape.type,
						...(root ? { x: shape.x + dx, y: shape.y + dy } : {}),
						meta: { ...shape.meta, ...meta },
					}
				})
			)
			for (const root of roots) created(root.id)
			return
		}
	}
}

const PUT_CONTENT_OFFSET = 100_000

/** Whether a shape's page rotation is off the page axes (not a multiple of 90°). */
export function isRotatedOffPageAxes(editor: Editor, id: TLShapeId) {
	return !areAnglesCompatible(editor.getShapePageTransform(id).rotation(), 0)
}

// The editor skips locked shapes without a word, which would report an edit that never happened.
function assertUnlocked(editor: Editor, shape: TLShape) {
	if (editor.isShapeOrAncestorLocked(shape)) {
		throw new Error(`Shape "${fromShapeId(shape.id)}" is locked`)
	}
}

/** What ops get to work with inside one batch. */
export interface BatchContext {
	editor: Editor
	journal: BatchJournal
	memory: RunMemory
	/** Apply one bare action now; returns the short ids it created. Throws on failure. */
	apply(action: CanvasAction): string[]
}

// One `meta` entry per key, because sync patches `meta` one entry deep: a shared map would be sent
// whole, and two tabs writing at once would erase each other's keys. The file object clears them.
function recordBatchKey(editor: Editor, { batchKey, userId = '' }: Attribution) {
	if (!batchKey) return
	const meta = { ...editor.getDocumentSettings().meta }
	meta[getBatchKeyMetaEntry(userId, batchKey)] = Date.now()
	// Out of history, so undoing the batch doesn't make it look unapplied to a resend.
	editor.updateDocumentSettings({ meta })
}

/**
 * Run a batch: one history entry and one batch id, stamped on every shape it creates or changes.
 * The body applies actions through `ctx.apply`. Returns the batch id.
 */
export function runBatch(
	editor: Editor,
	attribution: Attribution,
	body: (ctx: BatchContext) => void
): string {
	const batchId = uniqueId()
	const stamp: AgentShapeMeta = { batchId, at: new Date().toISOString() }
	if (attribution.runId) stamp.runId = attribution.runId
	if (attribution.userId) stamp.userId = attribution.userId
	const journal: BatchJournal = { stamp, created: [] }
	const memory = runMemory(editor, attribution.runId)
	const ctx: BatchContext = {
		editor,
		journal,
		memory,
		apply(action) {
			const created: string[] = []
			applyAction(editor, action, journal, created)
			for (const id of created) memory.created.push(toShapeId(id))
			return created
		},
	}
	// Ops mark their own stopping points so each can be rolled back; squashing leaves one undo step.
	const mark = editor.markHistoryStoppingPoint('canvas ops batch')
	// In the batch's own transaction, so the server commits the key with the edits or not at all.
	editor.run(
		() => {
			recordBatchKey(editor, attribution)
			body(ctx)
		},
		{ history: 'record' }
	)
	editor.squashToMark(mark)
	return batchId
}
