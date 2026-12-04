import { atom, createShapeId, react, TLOnBeforeCommit, TLShape } from '@tldraw/editor'
import { TestEditor } from './TestEditor'

const ids = {
	a: createShapeId('a'),
	b: createShapeId('b'),
}

function setup(onBeforeCommit: TLOnBeforeCommit) {
	const editor = new TestEditor({}, { onBeforeCommit })
	const rejected: { reason: string; source: string }[] = []
	editor.on('commit-rejected', (event) => rejected.push(event))
	return { editor, rejected }
}

describe('onBeforeCommit in the editor', () => {
	it('reverts a rejected operation as a whole and emits rejected', async () => {
		const { editor, rejected } = setup(({ diff }) => {
			if (ids.b in diff.added) {
				return { reason: 'no b' }
			}
		})

		editor.run(() => {
			editor.createShapes([{ id: ids.a, type: 'geo' }])
			editor.createShapes([{ id: ids.b, type: 'geo' }])
		})

		expect(editor.getShape(ids.a)).toBeUndefined()
		expect(editor.getShape(ids.b)).toBeUndefined()
		expect(rejected).toEqual([])
		await Promise.resolve()
		expect(rejected).toEqual([{ reason: 'no b', source: 'local' }])
	})

	it('keeps what a rejected listener changes', async () => {
		const { editor } = setup(() => false)
		const lastReason = atom<string | null>('last reason', null)
		editor.on('commit-rejected', ({ reason }) => lastReason.set(reason))

		editor.createShapes([{ id: ids.a, type: 'geo' }])
		await Promise.resolve()

		expect(lastReason.get()).toBe('rejected')
	})

	it('keeps an allowed operation', () => {
		const { editor, rejected } = setup(() => {})
		editor.createShapes([{ id: ids.a, type: 'geo' }])
		expect(editor.getShape(ids.a)).toBeDefined()
		expect(rejected).toEqual([])
	})

	it('gives no undo entry for a rejected operation', () => {
		let allow = true
		const { editor } = setup(() => allow)
		editor.markHistoryStoppingPoint()
		editor.createShapes([{ id: ids.a, type: 'geo', x: 0 }])
		editor.markHistoryStoppingPoint()
		allow = false
		editor.updateShape({ id: ids.a, type: 'geo', x: 100 })
		expect(editor.getShape(ids.a)!.x).toBe(0)

		allow = true
		editor.undo()
		expect(editor.getShape(ids.a)).toBeUndefined()
	})

	it('treats false as a rejection and a throw as reason error', async () => {
		let result: () => boolean = () => false
		const { editor, rejected } = setup(() => result())
		editor.createShapes([{ id: ids.a, type: 'geo' }])

		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
		result = () => {
			throw new Error('boom')
		}
		editor.createShapes([{ id: ids.a, type: 'geo' }])
		consoleError.mockRestore()

		expect(editor.getShape(ids.a)).toBeUndefined()
		await Promise.resolve()
		expect(rejected.map((r) => r.reason)).toEqual(['rejected', 'error'])
	})

	it('only gets document changes, and reads the state before and after the operation', () => {
		const seen: [number | undefined, number | undefined][] = []
		const typeNames = new Set<string>()
		const { editor } = setup(({ diff, before, after }) => {
			for (const record of Object.values(diff.updated)) {
				typeNames.add(record[1].typeName)
			}
			if (ids.a in diff.updated) {
				seen.push([
					(before.get(ids.a) as TLShape | undefined)?.x,
					(after.get(ids.a) as TLShape | undefined)?.x,
				])
			}
		})
		editor.createShapes([{ id: ids.a, type: 'geo', x: 0 }])
		editor.select(ids.a)
		editor.updateShape({ id: ids.a, type: 'geo', x: 100 })

		expect(seen).toEqual([[0, 100]])
		expect(typeNames.has('instance_page_state')).toBe(false)
	})

	it('does not check what side effects write in response to remote changes', () => {
		let allow = true
		const { editor, rejected } = setup(() => allow)
		editor.createShapes([{ id: ids.a, type: 'geo' }])
		const remoteShape = editor.getShape(ids.a)!
		editor.deleteShapes([ids.a])
		editor.sideEffects.registerAfterCreateHandler('shape', (shape) => {
			if (shape.id === ids.a) {
				editor.createShapes([{ id: ids.b, type: 'geo' }])
			}
		})

		allow = false
		editor.store.mergeRemoteChanges(() => {
			editor.store.put([remoteShape])
		})

		expect(editor.getShape(ids.a)).toBeDefined()
		expect(editor.getShape(ids.b)).toBeDefined()
		expect(rejected).toEqual([])
	})

	it('passes the current user', () => {
		const contexts: { userId: string | null }[] = []
		const { editor } = setup(({ userId }) => {
			contexts.push({ userId })
		})
		editor.createShapes([{ id: ids.a, type: 'geo' }])
		expect(contexts[0]).toHaveProperty('userId')
	})
})

describe('permission handlers', () => {
	it('allows a permission with no handler', () => {
		const editor = new TestEditor()
		expect(editor.can('create-shapes')).toBe(true)
	})

	it('asks the registered handlers, and any rejection rejects', () => {
		const editor = new TestEditor()
		const removeA = editor.registerPermissionHandler('delete-shapes', () => true)
		const removeB = editor.registerPermissionHandler('delete-shapes', () => ({ reason: 'b' }))
		const removeC = editor.registerPermissionHandler('delete-shapes', () => false)
		expect(editor.can('delete-shapes')).toBe(false)
		expect(editor.can('edit-shapes')).toBe(true)

		removeB()
		expect(editor.can('delete-shapes')).toBe(false)
		removeC()
		expect(editor.can('delete-shapes')).toBe(true)
		removeA()
	})

	it('passes the data to the handlers, which also run without it', () => {
		const editor = new TestEditor()
		const seen: unknown[] = []
		editor.registerPermissionHandler('create-shapes', (data) => {
			seen.push(data)
			return !data?.shapes.some((shape) => shape.type === 'arrow')
		})
		expect(editor.can('create-shapes', { shapes: [{ type: 'geo' }] })).toBe(true)
		expect(editor.can('create-shapes', { shapes: [{ type: 'arrow' }] })).toBe(false)
		expect(editor.can('create-shapes')).toBe(true)
		expect(seen).toEqual([
			{ shapes: [{ type: 'geo' }] },
			{ shapes: [{ type: 'arrow' }] },
			undefined,
		])
	})

	it('allows none of the shape and page permissions in a readonly editor', () => {
		const editor = new TestEditor()
		editor.updateInstanceState({ isReadonly: true })
		expect(editor.can('create-shapes')).toBe(false)
		expect(editor.can('delete-page')).toBe(false)
		expect(editor.can('add-comment')).toBe(true)
	})

	it('is reactive', () => {
		const editor = new TestEditor()
		let latest = true
		const stop = react('permission', () => {
			latest = editor.can('edit-shapes')
		})

		const remove = editor.registerPermissionHandler(
			'edit-shapes',
			() => editor.getSelectedShapeIds().length <= 1
		)
		editor.createShapes([
			{ id: ids.a, type: 'geo' },
			{ id: ids.b, type: 'geo' },
		])
		editor.select(ids.a, ids.b)
		expect(latest).toBe(false)

		remove()
		expect(latest).toBe(true)
		stop()
	})
})
