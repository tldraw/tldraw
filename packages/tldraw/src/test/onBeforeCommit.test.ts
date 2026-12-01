import { atom, createShapeId, TLOnBeforeCommit, TLShape } from '@tldraw/editor'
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
		const { editor, rejected } = setup((diff) => {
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

	it('only gets document changes, and reads records before and after the operation', () => {
		const seen: unknown[] = []
		const typeNames = new Set<string>()
		const { editor } = setup((diff, { getBefore, getAfter }) => {
			for (const record of Object.values(diff.updated)) {
				typeNames.add(record[1].typeName)
			}
			if (ids.a in diff.updated) {
				const x = (record: unknown) => (record as TLShape | undefined)?.x
				seen.push({
					a: [x(getBefore(ids.a)), x(getAfter(ids.a))],
					b: [x(getBefore(ids.b)), x(getAfter(ids.b))],
				})
			}
		})
		editor.createShapes([{ id: ids.a, type: 'geo', x: 0 }])
		editor.select(ids.a)
		editor.run(() => {
			editor.updateShape({ id: ids.a, type: 'geo', x: 100 })
			editor.createShapes([{ id: ids.b, type: 'geo', x: 50 }])
		})

		expect(seen).toEqual([{ a: [0, 100], b: [undefined, 50] }])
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
		const { editor } = setup((_diff, { userId }) => {
			contexts.push({ userId })
		})
		editor.createShapes([{ id: ids.a, type: 'geo' }])
		expect(contexts[0]).toHaveProperty('userId')
	})
})
