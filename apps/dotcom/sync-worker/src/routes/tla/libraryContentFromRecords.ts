import { SerializedSchema } from '@tldraw/store'
import {
	TLAsset,
	TLBinding,
	TLPageId,
	TLRecord,
	TLShape,
	TLShapeId,
	isPageId,
	isShapeId,
} from '@tldraw/tlschema'

/** What a library item stores, made from a board's records rather than by an editor. */
export interface RecordsLibraryContent {
	schema: SerializedSchema
	shapes: TLShape[]
	rootShapeIds: TLShapeId[]
	bindings: TLBinding[]
	assets: TLAsset[]
}

export type LibraryContentFromRecords =
	| {
			ok: true
			content: RecordsLibraryContent
			/** Bindings to shapes left out, such as an arrow's to a box that isn't saved: not kept. */
			droppedBindings: number
	  }
	| { ok: false; reason: 'shapes_missing'; missing: string[] }
	| { ok: false; reason: 'mixed_pages' }

/**
 * The shapes and everything under them, as `Editor.getContentFromCurrentPage` gathers them for a
 * copy: roots placed and turned on the page, the bindings among them and the assets they use. Without
 * an editor, bindings that leave the set are dropped rather than handed to their BindingUtil, so an
 * arrow bound to a shape left out keeps whichever end its record last stored.
 */
export function getLibraryContentFromRecords(
	records: TLRecord[],
	requestedIds: TLShapeId[],
	schema: SerializedSchema
): LibraryContentFromRecords {
	const shapesById = new Map<string, TLShape>()
	const childrenByParent = new Map<string, TLShape[]>()
	const bindings: TLBinding[] = []
	const assetsById = new Map<string, TLAsset>()
	for (const record of records) {
		if (record.typeName === 'shape') {
			shapesById.set(record.id, record)
			const siblings = childrenByParent.get(record.parentId)
			if (siblings) siblings.push(record)
			else childrenByParent.set(record.parentId, [record])
		} else if (record.typeName === 'binding') {
			bindings.push(record)
		} else if (record.typeName === 'asset') {
			assetsById.set(record.id, record)
		}
	}

	const missing = requestedIds.filter((id) => !shapesById.has(id))
	if (missing.length) return { ok: false, reason: 'shapes_missing', missing }

	const pageOf = (shape: TLShape): TLPageId | undefined => {
		let current: TLShape | undefined = shape
		while (current) {
			if (isPageId(current.parentId)) return current.parentId
			current = shapesById.get(current.parentId)
		}
		return undefined
	}
	const pageIds = new Set(requestedIds.map((id) => pageOf(shapesById.get(id)!)))
	if (pageIds.size !== 1) return { ok: false, reason: 'mixed_pages' }
	const pageId = [...pageIds][0]!

	// Sorted by index at each level, as the editor's descendant walk is.
	const included = new Set<TLShapeId>()
	const visit = (id: TLShapeId) => {
		if (included.has(id)) return
		included.add(id)
		const children = [...(childrenByParent.get(id) ?? [])].sort((a, b) =>
			a.index < b.index ? -1 : a.index > b.index ? 1 : 0
		)
		for (const child of children) visit(child.id)
	}
	for (const id of requestedIds) visit(id)

	const shapes: TLShape[] = []
	const rootShapeIds: TLShapeId[] = []
	for (const id of included) {
		const shape = shapesById.get(id)!
		if (isShapeId(shape.parentId) && included.has(shape.parentId)) {
			shapes.push(shape)
			continue
		}
		const { x, y, rotation } = getPageTransform(shape, shapesById)
		shapes.push({ ...shape, x, y, rotation, parentId: pageId })
		rootShapeIds.push(id)
	}

	const kept = bindings.filter((b) => included.has(b.fromId) && included.has(b.toId))
	const touching = bindings.filter((b) => included.has(b.fromId) || included.has(b.toId))

	const assets: TLAsset[] = []
	for (const shape of shapes) {
		const assetId = (shape.props as { assetId?: unknown }).assetId
		if (typeof assetId !== 'string') continue
		const asset = assetsById.get(assetId)
		if (asset && !assets.includes(asset)) assets.push(asset)
	}

	return {
		ok: true,
		content: { schema, shapes, rootShapeIds, bindings: kept, assets },
		droppedBindings: touching.length - kept.length,
	}
}

// A shape's x, y and rotation are relative to its parent shape; this composes them up to the page.
function getPageTransform(shape: TLShape, shapesById: Map<string, TLShape>) {
	let x = shape.x
	let y = shape.y
	let rotation = shape.rotation
	let parent = shapesById.get(shape.parentId)
	while (parent) {
		const cos = Math.cos(parent.rotation)
		const sin = Math.sin(parent.rotation)
		;[x, y] = [parent.x + x * cos - y * sin, parent.y + x * sin + y * cos]
		rotation += parent.rotation
		parent = shapesById.get(parent.parentId)
	}
	return { x, y, rotation }
}
