import type { TLContent } from 'tldraw'
import { z } from 'zod'

// Zod decides whether to compile validators with `new Function` when a schema is created. In local dev
// the CSP that forbids it is a meta tag that arrives after that, so the first batch threw an EvalError.
z.config({ jitless: true })

// The canvas op vocabulary. Ops are what a collaborator would say ("put a label above the heart",
// "connect these"); they compile to bare actions (CanvasAction), the only thing that touches the
// editor.

export const CanvasColorSchema = z.enum([
	'black',
	'grey',
	'light-violet',
	'violet',
	'blue',
	'light-blue',
	'yellow',
	'orange',
	'green',
	'light-green',
	'light-red',
	'red',
	'white',
])
export type CanvasColor = z.infer<typeof CanvasColorSchema>

export const CanvasFillSchema = z.enum(['none', 'semi', 'solid', 'pattern', 'fill'])
export type CanvasFill = z.infer<typeof CanvasFillSchema>
export const CanvasDashSchema = z.enum(['draw', 'solid', 'dashed', 'dotted'])
export type CanvasDash = z.infer<typeof CanvasDashSchema>
export const CanvasSizeSchema = z.enum(['s', 'm', 'l', 'xl'])
export type CanvasSize = z.infer<typeof CanvasSizeSchema>
export const CanvasFontSchema = z.enum(['draw', 'sans', 'serif', 'mono'])
export type CanvasFont = z.infer<typeof CanvasFontSchema>
// Named apart from the ops' `align`, which aligns a shape with its target rather than its text.
export const CanvasTextAlignSchema = z.enum(['start', 'middle', 'end'])
export type CanvasTextAlign = z.infer<typeof CanvasTextAlignSchema>

export const CanvasGeoSchema = z.enum([
	'rectangle',
	'ellipse',
	'triangle',
	'diamond',
	'hexagon',
	'star',
	'cloud',
	'heart',
	'arrow-right',
	'arrow-left',
	'arrow-up',
	'arrow-down',
	'x-box',
	'check-box',
])
export type CanvasGeo = z.infer<typeof CanvasGeoSchema>

// Bounded because one shape at 1e300 makes the page's bounds useless for everyone on the board.
const coordinate = z.number().min(-1_000_000).max(1_000_000)
const extent = z.number().positive().max(100_000)
const gap = z.number().min(0).max(10_000)
const shapeIdString = z.string().min(1).max(200)
const text = z.string().max(5000)
const optionalId = shapeIdString.regex(/^[A-Za-z0-9:_-]+$/).optional()
const PointSchema = z.object({ x: coordinate, y: coordinate })

const PathFields = {
	id: optionalId,
	points: z.array(PointSchema).min(2).max(256),
	closed: z.boolean().optional(),
	smooth: z.boolean().optional(),
	color: CanvasColorSchema.optional(),
	fill: CanvasFillSchema.optional(),
	dash: CanvasDashSchema.optional(),
	size: CanvasSizeSchema.optional(),
}

/** How ops name shapes without coordinates. An ambiguous or empty match is an op error. */
export const RefSchema = z.union([
	shapeIdString,
	z.object({ text: z.string().min(1).max(200) }),
	z.object({ selected: z.literal(true) }),
	z.object({ created: z.union([z.literal('last'), z.number().int().min(0)]) }),
	z.object({ description: z.string().min(1).max(200) }),
])
export type Ref = z.infer<typeof RefSchema>

export const RefListSchema = z.union([
	z.array(RefSchema).min(1).max(200),
	z.object({ selected: z.literal(true) }),
	z.object({ created: z.literal('all') }),
	z.object({ text: z.string().min(1).max(200) }),
])
export type RefList = z.infer<typeof RefListSchema>

const NewSubjectKind = z.enum(['label', 'note', 'box', 'ellipse', 'shape'])

/** A shape an op creates, described by kind rather than geometry. */
export interface NewSubject {
	kind?: z.infer<typeof NewSubjectKind>
	text?: string
	geo?: CanvasGeo
	w?: number
	h?: number
	color?: CanvasColor
	fill?: CanvasFill
	dash?: CanvasDash
	size?: CanvasSize
	font?: CanvasFont
	textAlign?: CanvasTextAlign
	verticalAlign?: CanvasTextAlign
	id?: string
}

const Relation = z.enum(['above', 'below', 'left_of', 'right_of', 'inside', 'centered_on'])
const Align = z.enum(['start', 'center', 'end'])
const TargetOrPoint = z.union([RefSchema, z.strictObject({ point: PointSchema })])
// As clients pick library item ids; see isClientPickedId in the sync worker.
const LibraryItemIdSchema = z.string().regex(/^[A-Za-z0-9_-]{21}$/)

const InsertOpSchema = z.strictObject({
	op: z.literal('insert'),
	item: LibraryItemIdSchema,
	at: PointSchema.optional(),
	relation: Relation.optional(),
	target: RefSchema.optional(),
	gap: gap.optional(),
	align: Align.optional(),
})

const OpSchemasWithoutInsert = [
	z.strictObject({ op: z.literal('path'), ...PathFields }),
	z.strictObject({
		op: z.literal('duplicate'),
		subject: RefSchema,
		id: optionalId,
		at: PointSchema,
		text: text.optional(),
	}),
	z.strictObject({
		op: z.literal('add'),
		kind: NewSubjectKind.optional(),
		text: text.optional(),
		id: optionalId,
		geo: CanvasGeoSchema.optional(),
		w: extent.optional(),
		h: extent.optional(),
		color: CanvasColorSchema.optional(),
		fill: CanvasFillSchema.optional(),
		dash: CanvasDashSchema.optional(),
		size: CanvasSizeSchema.optional(),
		font: CanvasFontSchema.optional(),
		textAlign: CanvasTextAlignSchema.optional(),
		verticalAlign: CanvasTextAlignSchema.optional(),
		relation: Relation.optional(),
		target: RefSchema.optional(),
		at: PointSchema.optional(),
		gap: gap.optional(),
		align: Align.optional(),
	}),
	z.strictObject({
		op: z.literal('place'),
		subject: RefSchema,
		relation: Relation.optional(),
		target: RefSchema.optional(),
		at: PointSchema.optional(),
		gap: gap.optional(),
		align: Align.optional(),
		w: extent.optional(),
		h: extent.optional(),
		text: text.optional(),
		color: CanvasColorSchema.optional(),
		fill: CanvasFillSchema.optional(),
		dash: CanvasDashSchema.optional(),
		size: CanvasSizeSchema.optional(),
		font: CanvasFontSchema.optional(),
		textAlign: CanvasTextAlignSchema.optional(),
		verticalAlign: CanvasTextAlignSchema.optional(),
	}),
	z.strictObject({
		op: z.literal('label'),
		target: TargetOrPoint,
		text,
		side: z.enum(['above', 'below', 'left', 'right', 'auto']).optional(),
		arrow: z.boolean().optional(),
		gap: gap.optional(),
		color: CanvasColorSchema.optional(),
		size: CanvasSizeSchema.optional(),
		id: optionalId,
	}),
	z.strictObject({
		op: z.literal('connect'),
		from: TargetOrPoint,
		to: TargetOrPoint,
		text: text.optional(),
		color: CanvasColorSchema.optional(),
		dash: CanvasDashSchema.optional(),
		id: optionalId,
	}),
	z.strictObject({
		op: z.literal('rename'),
		target: RefSchema,
		text,
		fit: z.enum(['widen', 'shrink_text']).optional(),
	}),
	z.strictObject({
		op: z.literal('restyle'),
		targets: RefListSchema,
		color: CanvasColorSchema.optional(),
		fill: CanvasFillSchema.optional(),
		dash: CanvasDashSchema.optional(),
		size: CanvasSizeSchema.optional(),
		font: CanvasFontSchema.optional(),
		textAlign: CanvasTextAlignSchema.optional(),
		verticalAlign: CanvasTextAlignSchema.optional(),
		like: RefSchema.optional(),
	}),
	z.strictObject({
		op: z.literal('remove'),
		targets: RefListSchema,
	}),
	z.strictObject({
		op: z.literal('untangle'),
		targets: RefListSchema,
		keepNear: z.array(RefSchema).max(200).optional(),
		maxDistance: z.number().positive().max(2000).optional(),
	}),
	z.strictObject({
		op: z.literal('resize'),
		target: RefSchema,
		w: extent.optional(),
		h: extent.optional(),
		scale: z.number().positive().max(100).optional(),
		anchor: z.enum(['top-left', 'center']).optional(),
	}),
] as const

export const CanvasOpSchema = z.discriminatedUnion('op', [
	...OpSchemasWithoutInsert,
	InsertOpSchema,
])
export type CanvasOp = z.infer<typeof CanvasOpSchema>

/**
 * A batch runs synchronously in the user's tab, so its size bounds how long the tab stalls. MCP
 * can't stream, so a whole agent reply arrives as one batch. Measured in the headless test
 * editor, 1,000 ops took 0.5s placed at points and 1.1s placed relative to targets (the solver
 * checks every shape on the page, so 2,000 took 4.3s); a real tab also renders, so it's slower.
 */
const MAX_OPS_PER_BATCH = 1000

// Each item's content is loaded before the batch runs.
const MAX_INSERTED_ITEMS = 20

export const OpsBatchSchema = z
	.object({
		ops: z.array(CanvasOpSchema).max(MAX_OPS_PER_BATCH),
	})
	.strict()
	.refine((batch) => getInsertedItemIds(batch.ops).length <= MAX_INSERTED_ITEMS, {
		message: `A batch can insert at most ${MAX_INSERTED_ITEMS} different library items; split the work across calls`,
	})
export type OpsBatch = z.infer<typeof OpsBatchSchema>

/** For a user without libraries: an insert op fails the batch as an unknown op. */
export const OpsBatchWithoutInsertSchema = z
	.object({
		ops: z.array(z.discriminatedUnion('op', [...OpSchemasWithoutInsert])).max(MAX_OPS_PER_BATCH),
	})
	.strict()

export function getInsertedItemIds(ops: readonly CanvasOp[]) {
	return [...new Set(ops.flatMap((op) => (op.op === 'insert' ? [op.item] : [])))]
}

/** Who asked for a batch; stamped on every shape the batch creates or changes. */
export const AttributionSchema = z.object({
	runId: z.string().max(200).optional(),
	userId: z.string().max(200).optional(),
	batchKey: z.string().max(200).optional(),
})
export type Attribution = z.infer<typeof AttributionSchema>

/** What a batch stamps on `shape.meta.agent` (created) and `shape.meta.agentEdit` (changed). */
export interface AgentShapeMeta {
	batchId: string
	runId?: string
	userId?: string
	/** ISO timestamp of the batch */
	at: string
}

/** What one op did, so the sender learns where things landed. */
export interface OpResult {
	index: number
	op: CanvasOp['op']
	ok: boolean
	shapeIds: string[]
	message: string
	/** What the op did beyond the literal request (a nudge, a shrink, an inherited style), or a warning about its neighbours, if anything */
	adjusted?: string
}

export interface ApplyOpsResult {
	batchId: string
	applied: number
	errors: string[]
	results: OpResult[]
}

/** An arrow endpoint: a point in page space, or a shape to bind to. */
export type ArrowTerminal = { x: number; y: number } | { shapeId: string }

interface StyleFields {
	color?: CanvasColor
	fill?: CanvasFill
	dash?: CanvasDash
	size?: CanvasSize
}

interface TextStyleFields {
	font?: CanvasFont
	textAlign?: CanvasTextAlign
	verticalAlign?: CanvasTextAlign
}

/**
 * What ops compile to; the only thing that touches the editor. Internal: senders send ops, so
 * actions are never validated input.
 */
export type CanvasAction =
	| ({
			type: 'create_path'
			id?: string
			points: Array<{ x: number; y: number }>
			closed?: boolean
			smooth?: boolean
	  } & StyleFields)
	| { type: 'duplicate_shape'; shapeId: string; id?: string; x: number; y: number; text?: string }
	| {
			type: 'create_text'
			id?: string
			text: string
			x: number
			y: number
			color?: CanvasColor
			size?: CanvasSize
			font?: CanvasFont
			textAlign?: CanvasTextAlign
	  }
	| ({
			type: 'create_shape'
			id?: string
			geo: CanvasGeo
			x: number
			y: number
			w: number
			h: number
			text?: string
			align?: 'start' | 'end'
	  } & StyleFields &
			TextStyleFields)
	| ({
			type: 'create_note'
			id?: string
			text: string
			x: number
			y: number
			color?: CanvasColor
	  } & TextStyleFields)
	| {
			type: 'create_arrow'
			id?: string
			from: ArrowTerminal
			to: ArrowTerminal
			text?: string
			color?: CanvasColor
			dash?: CanvasDash
	  }
	| ({
			type: 'update_shape'
			shapeId: string
			x?: number
			y?: number
			w?: number
			h?: number
			text?: string
	  } & StyleFields &
			TextStyleFields)
	| { type: 'delete_shapes'; shapeIds: string[] }
	// Content the worker loaded for an insert op; never from the sender.
	| { type: 'put_content'; content: TLContent; x: number; y: number }
