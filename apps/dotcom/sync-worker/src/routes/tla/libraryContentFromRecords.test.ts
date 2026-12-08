import { TLRecord, TLShapeId } from '@tldraw/tlschema'
import { describe, expect, it } from 'vitest'
import { getLibraryContentFromRecords } from './libraryContentFromRecords'

const schema = { schemaVersion: 2, sequences: {} } as const

function shape(id: string, parentId: string, props: Partial<Record<string, unknown>> = {}) {
	return {
		typeName: 'shape',
		id: `shape:${id}`,
		type: 'geo',
		parentId,
		index: 'a1',
		x: 0,
		y: 0,
		rotation: 0,
		isLocked: false,
		opacity: 1,
		meta: {},
		props: {},
		...props,
	} as unknown as TLRecord
}

function binding(id: string, fromId: string, toId: string) {
	return {
		typeName: 'binding',
		id: `binding:${id}`,
		type: 'arrow',
		fromId: `shape:${fromId}`,
		toId: `shape:${toId}`,
		props: {},
		meta: {},
	} as unknown as TLRecord
}

const ids = (...names: string[]) => names.map((n) => `shape:${n}` as TLShapeId)

describe('getLibraryContentFromRecords', () => {
	it('places a shape inside a rotated group on the page, and keeps its children as they are', () => {
		const records = [
			shape('group', 'page:1', { x: 100, y: 50, rotation: Math.PI / 2, type: 'group' }),
			shape('box', 'shape:group', { x: 10, y: 0 }),
			shape('label', 'shape:box', { x: 1, y: 2 }),
		]
		const result = getLibraryContentFromRecords(records, ids('box'), schema)
		if (!result.ok) throw new Error(result.reason)

		expect(result.content.rootShapeIds).toEqual(ids('box'))
		const [box, label] = result.content.shapes
		expect({ x: box.x, y: box.y, rotation: box.rotation, parentId: box.parentId }).toEqual({
			x: 100,
			y: 60,
			rotation: Math.PI / 2,
			parentId: 'page:1',
		})
		expect(label).toEqual(records[2])
	})

	it('keeps bindings among the saved shapes and counts the ones it drops', () => {
		const records = [
			shape('a', 'page:1'),
			shape('b', 'page:1'),
			shape('arrow', 'page:1', { type: 'arrow' }),
			shape('outside', 'page:1'),
			binding('1', 'arrow', 'a'),
			binding('2', 'arrow', 'outside'),
		]
		const result = getLibraryContentFromRecords(records, ids('a', 'b', 'arrow'), schema)
		if (!result.ok) throw new Error(result.reason)

		expect(result.content.bindings.map((b) => b.id)).toEqual(['binding:1'])
		expect(result.droppedBindings).toBe(1)
	})

	it('brings the assets the shapes use, once each', () => {
		const asset = { typeName: 'asset', id: 'asset:1', type: 'image', props: {}, meta: {} }
		const records = [
			shape('img1', 'page:1', { type: 'image', props: { assetId: 'asset:1' } }),
			shape('img2', 'page:1', { type: 'image', props: { assetId: 'asset:1' } }),
			asset as unknown as TLRecord,
		]
		const result = getLibraryContentFromRecords(records, ids('img1', 'img2'), schema)
		if (!result.ok) throw new Error(result.reason)
		expect(result.content.assets).toEqual([asset])
	})

	it('names the ids it cannot find', () => {
		const result = getLibraryContentFromRecords([shape('a', 'page:1')], ids('a', 'gone'), schema)
		expect(result).toEqual({ ok: false, reason: 'shapes_missing', missing: ['shape:gone'] })
	})

	it('refuses shapes from more than one page', () => {
		const records = [shape('a', 'page:1'), shape('b', 'page:2')]
		expect(getLibraryContentFromRecords(records, ids('a', 'b'), schema)).toEqual({
			ok: false,
			reason: 'mixed_pages',
		})
	})
})
