import {
	atom,
	createShapeId,
	createUserId,
	TLOnBeforeCommit,
	TLShape,
	transact,
	UserRecordType,
} from '@tldraw/editor'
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
		expect(rejected).toEqual([{ reason: 'no b', source: 'local', diff: expect.anything() }])
		await Promise.resolve()
		expect(rejected).toHaveLength(1)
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

	it('leaves the tool at rest after a rejected click', () => {
		const { editor, rejected } = setup(() => false)
		editor.setCurrentTool('geo')
		editor.pointerDown(100, 100).pointerUp(100, 100)
		editor.pointerMove(300, 300)

		expect(editor.getCurrentPageShapes()).toEqual([])
		expect(editor.inputs.getIsPointing()).toBe(false)
		expect(editor.getPath()).toBe('select.idle')
		expect(editor.getCanUndo()).toBe(false)
		expect(rejected).toHaveLength(1)
	})

	it('keeps the selection when a nudge is rejected', () => {
		let allow = true
		const { editor, rejected } = setup(() => allow)
		editor.createShapes([{ id: ids.a, type: 'geo', x: 0 }])
		editor.select(ids.a)
		allow = false
		editor.keyDown('ArrowRight').keyUp('ArrowRight')

		expect(editor.getShape(ids.a)!.x).toBe(0)
		expect(editor.getSelectedShapeIds()).toEqual([ids.a])
		expect(rejected).toHaveLength(1)
	})

	it('cancels a tool whose input was handled inside an outer run', () => {
		const { editor, rejected } = setup(() => false)
		editor.setCurrentTool('line')
		editor.run(() => {
			editor.pointerDown(100, 100)
		})

		expect(editor.getCurrentPageShapes()).toEqual([])
		expect(editor.getPath()).toBe('line.idle')
		expect(rejected).toHaveLength(1)
	})

	it('does not count input handled in an earlier transaction', () => {
		let allow = true
		const { editor, rejected } = setup(() => allow)
		editor.setCurrentTool('geo')
		transact(() => {
			editor.pointerDown(10, 10)
		})
		allow = false
		editor.createShape({ id: ids.a, type: 'geo' })

		expect(editor.getPath()).toBe('geo.pointing')
		expect(rejected).toHaveLength(1)
	})

	it('does not loop when the current user record is rejected', () => {
		const sam = createUserId('sam')
		const currentUser = atom('current user', UserRecordType.create({ id: sam, name: 'Sam' }))
		let checks = 0
		const editor = new TestEditor(
			{},
			{
				users: { currentUser, resolve: () => atom('user', null) },
				onBeforeCommit: ({ diff }) => {
					checks++
					if (sam in diff.updated) return { reason: 'no user writes' }
				},
			}
		)
		checks = 0
		currentUser.set(UserRecordType.create({ id: sam, name: 'Sammy' }))

		expect(checks).toBe(1)
		expect(editor.store.get(sam)?.name).toBe('Sam')
	})

	it.each(['removed', 'overwritten'])(
		'puts back the current user record when it is %s',
		(change) => {
			const sam = createUserId('sam')
			const currentUser = atom('current user', UserRecordType.create({ id: sam, name: 'Sam' }))
			const editor = new TestEditor(
				{},
				{ users: { currentUser, resolve: () => atom('user', null) } }
			)
			if (change === 'removed') editor.store.remove([sam])
			else editor.store.put([{ ...editor.store.get(sam)!, name: 'Imposter' }])

			expect(editor.store.get(sam)?.name).toBe('Sam')
		}
	)

	it('leaves edit mode when deleting the empty text is rejected', () => {
		let allow = true
		const { editor, rejected } = setup(() => allow)
		editor.doubleClick(300, 300)
		const textId = editor.getEditingShapeId()!
		expect(editor.getPath()).toBe('select.editing_shape')
		allow = false
		editor.pointerDown(600, 600).pointerUp(600, 600)

		expect(editor.getShape(textId)).toBeDefined()
		expect(editor.getPath()).toBe('select.idle')
		expect(editor.getEditingShapeId()).toBe(null)
		expect(rejected).toHaveLength(1)
	})

	it('cancels a drag when dropping into a frame is rejected', () => {
		vi.useFakeTimers()
		try {
			const frame = createShapeId('frame')
			const { editor, rejected } = setup(({ diff }) => {
				if (
					Object.values(diff.updated).some(
						([, to]) => to.typeName === 'shape' && to.id === ids.a && to.parentId === frame
					)
				) {
					return { reason: 'frame is locked' }
				}
			})
			editor.createShapes([
				{ id: frame, type: 'frame', x: 200, y: 0, props: { w: 200, h: 200 } },
				{ id: ids.a, type: 'geo', x: 0, y: 0, props: { w: 50, h: 50 } },
			])
			editor.pointerDown(25, 25, ids.a).pointerMove(60, 60).pointerMove(300, 100)
			vi.advanceTimersByTime(100)
			editor.pointerMove(310, 100).pointerUp()

			expect(editor.getPath()).toBe('select.idle')
			expect(editor.getShape(ids.a)).toMatchObject({
				x: 0,
				y: 0,
				parentId: editor.getCurrentPageId(),
			})
			expect(rejected).toHaveLength(1)
		} finally {
			vi.useRealTimers()
		}
	})

	it('emits one event for each rejected write made outside run', async () => {
		let allow = true
		const { editor, rejected } = setup(() => allow)
		editor.createShapes([{ id: ids.a, type: 'geo', x: 0 }])
		const shape = editor.getShape(ids.a)!
		allow = false
		editor.store.put([{ ...shape, x: 10 }])
		editor.store.put([{ ...shape, x: 20 }])
		await Promise.resolve()

		expect(editor.getShape(ids.a)!.x).toBe(0)
		expect(rejected).toHaveLength(2)
	})

	it('keeps an accepted start of a stroke when a later move is rejected', () => {
		let checks = 0
		const { editor } = setup(() => ++checks === 1)
		editor.setCurrentTool('draw')
		editor.pointerDown(100, 100).pointerMove(120, 130).pointerMove(160, 160).pointerUp(160, 160)

		// Finishing or removing the stroke would be a change of its own, rejected by the same check.
		expect(editor.getPath()).toBe('draw.idle')
		expect(editor.getCurrentPageShapes()).toMatchObject([
			{ type: 'draw', props: { isComplete: false } },
		])
	})

	it('cancels a drag whose shape is rejected, and does not retry it on later moves', () => {
		const { editor, rejected } = setup(() => false)
		editor.setCurrentTool('geo')
		editor.pointerDown(100, 100).pointerMove(200, 200)

		expect(editor.getCurrentPageShapes()).toEqual([])
		expect(editor.getPath()).toBe('geo.idle')
		expect(editor.inputs.getIsDragging()).toBe(false)

		editor.pointerMove(300, 300).pointerMove(400, 400).pointerUp(400, 400)
		expect(editor.getCurrentPageShapes()).toEqual([])
		expect(editor.getPath()).toBe('geo.idle')
		expect(rejected.map((r) => r.reason)).toEqual(['rejected'])
	})

	it('does not cancel the tool when a write from app code is rejected', () => {
		let allow = true
		const { editor, rejected } = setup(() => allow)
		editor.setCurrentTool('geo')
		editor.pointerDown(100, 100)
		allow = false
		editor.createShapes([{ id: ids.a, type: 'geo' }])

		expect(editor.getPath()).toBe('geo.pointing')
		expect(rejected).toHaveLength(1)
	})

	it.each(['undo', 'redo'] as const)(
		'keeps the history as it was when %s is rejected',
		(action) => {
			let allow = true
			const { editor } = setup(() => allow)
			editor.markHistoryStoppingPoint()
			editor.createShapes([{ id: ids.a, type: 'geo' }])
			if (action === 'redo') editor.undo()
			const counts = () => [editor.getCanUndo(), editor.getCanRedo()]
			const before = counts()

			allow = false
			editor[action]()

			expect(editor.getShape(ids.a) !== undefined).toBe(action === 'undo')
			expect(counts()).toEqual(before)
		}
	)

	it('passes the current user', () => {
		const contexts: { userId: string | null }[] = []
		const { editor } = setup(({ userId }) => {
			contexts.push({ userId })
		})
		editor.createShapes([{ id: ids.a, type: 'geo' }])
		expect(contexts[0]).toHaveProperty('userId')
	})
})
