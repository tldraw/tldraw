import {
	atom,
	computed,
	createShapeId,
	createUserId,
	PageRecordType,
	StateNode,
	TLOnBeforeCommit,
	TLShape,
	TLUser,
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
	it('reverts the document changes of a rejected operation and emits rejected', async () => {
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

	it('lets a rejected click finish, and does not try it again', () => {
		let checks = 0
		const { editor } = setup(() => (checks++, false))
		editor.setCurrentTool('geo')
		editor.pointerDown(50, 50).pointerUp(50, 50)

		expect(editor.getCurrentPageShapes()).toEqual([])
		expect(editor.inputs.getIsPointing()).toBe(false)
		editor.expectToBeIn('select.idle')

		const checksAfterClick = checks
		editor.pointerMove(60, 60).pointerMove(70, 70)
		expect(checks).toBe(checksAfterClick)
	})

	it('ends a drag when one of its writes is rejected', () => {
		let allow = true
		let checks = 0
		const { editor } = setup(() => (checks++, allow))
		editor.createShapes([{ id: ids.a, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } }])
		editor.pointerDown(50, 50, ids.a).pointerMove(60, 50)
		editor.expectToBeIn('select.translating')
		expect(editor.getShape(ids.a)!.x).toBe(10)

		allow = false
		editor.pointerMove(80, 50)
		editor.expectToBeIn('select.idle')
		// the cancel tried to move the shape back to where the drag started, and that write was
		// rejected too
		expect(editor.getShape(ids.a)!.x).toBe(10)
		// a second cancel would have cleared the selection
		expect(editor.getSelectedShapeIds()).toEqual([ids.a])

		const checksAfterCancel = checks
		editor.pointerMove(90, 50).pointerMove(100, 50)
		expect(checks).toBe(checksAfterCancel)
	})

	it('ends a drag when a drop into a frame is rejected', () => {
		const frameId = createShapeId('frame')
		const { editor } = setup(
			({ diff }) =>
				!Object.values(diff.updated).some(
					([from, to]) => (from as TLShape).parentId !== (to as TLShape).parentId
				)
		)
		editor.createShapes([
			{ id: frameId, type: 'frame', x: 200, y: 200, props: { w: 200, h: 200 } },
			{ id: ids.a, type: 'geo', x: 0, y: 0, props: { w: 50, h: 50 } },
		])
		editor.pointerDown(25, 25, ids.a).pointerMove(30, 30).pointerMove(300, 300)
		// the drop is made from a timer, not from a pointer event
		vi.advanceTimersByTime(400)

		editor.expectToBeIn('select.idle')
		expect(editor.getShape(ids.a)).toMatchObject({
			parentId: editor.getCurrentPageId(),
			x: 0,
			y: 0,
		})
	})

	it('leaves a tool alone that a rejection already cancelled, while the button is still down', () => {
		const frameId = createShapeId('frame')
		const { editor } = setup(
			({ diff }) =>
				!Object.values(diff.updated).some(
					([from, to]) =>
						(from as TLShape).parentId !== (to as TLShape).parentId ||
						(from as TLShape).opacity !== (to as TLShape).opacity
				)
		)
		editor.createShapes([
			{ id: frameId, type: 'frame', x: 200, y: 200, props: { w: 200, h: 200 } },
			{ id: ids.a, type: 'geo', x: 0, y: 0, props: { w: 50, h: 50 } },
		])
		editor.pointerDown(25, 25, ids.a).pointerMove(30, 30).pointerMove(300, 300)
		vi.advanceTimersByTime(400)
		editor.expectToBeIn('select.idle')

		// a cancel in the select tool's idle state would clear the selection
		editor.updateShape({ id: ids.a, type: 'geo', opacity: 0.5 })
		expect(editor.getSelectedShapeIds()).toEqual([ids.a])
	})

	it('ends an interaction that started without a pointer down', () => {
		let allow = true
		const { editor } = setup(() => allow)
		editor.createShapes([{ id: ids.a, type: 'geo' }])
		editor.setCurrentTool('eraser.erasing', {})

		allow = false
		editor.updateShape({ id: ids.a, type: 'geo', opacity: 0.5 })

		editor.expectToBeIn('eraser.idle')
	})

	it('leaves a tool without child states alone', () => {
		class CustomTool extends StateNode {
			static override id = 'custom'
			override onCancel() {
				this.editor.setCurrentTool('select')
			}
		}
		let allow = true
		const editor = new TestEditor({ tools: [CustomTool] }, { onBeforeCommit: () => allow })
		editor.createShapes([{ id: ids.a, type: 'geo' }])
		editor.setCurrentTool('custom')

		allow = false
		editor.updateShape({ id: ids.a, type: 'geo', opacity: 0.5 })

		editor.expectToBeIn('custom')
	})

	it('ends an interaction for input sent inside another operation', () => {
		const { editor } = setup(() => false)
		editor.setCurrentTool('line')
		editor.run(() => editor.pointerDown(50, 50))
		editor.expectToBeIn('line.idle')
	})

	it('brings a page back as it was when its delete is rejected', () => {
		let allow = true
		const { editor } = setup(() => allow)
		const pageId = PageRecordType.createId('two')
		editor.createPage({ id: pageId, name: 'Two' }).setCurrentPage(pageId)
		editor.createShapes([{ id: ids.a, type: 'geo' }]).select(ids.a)
		editor.setCamera({ x: 100, y: 200, z: 2 })

		allow = false
		editor.deletePage(pageId)

		expect(editor.getCurrentPageId()).toBe(pageId)
		expect(editor.getSelectedShapeIds()).toEqual([ids.a])
		expect(editor.getCamera()).toMatchObject({ x: 100, y: 200, z: 2 })
	})

	it('keeps the selection when an undo is rejected', () => {
		let allow = true
		const { editor } = setup(() => allow)
		editor.markHistoryStoppingPoint()
		editor.createShapes([{ id: ids.a, type: 'geo' }]).select(ids.a)

		allow = false
		editor.undo()
		expect(editor.getSelectedShapeIds()).toEqual([ids.a])
	})

	it('leaves undo and redo where they were when the check rejects them', () => {
		let allow = true
		const { editor } = setup(() => allow)
		editor.markHistoryStoppingPoint()
		editor.createShapes([{ id: ids.a, type: 'geo' }])
		editor.markHistoryStoppingPoint()
		editor.createShapes([{ id: ids.b, type: 'geo' }])
		editor.undo()
		const before = { canUndo: editor.getCanUndo(), canRedo: editor.getCanRedo() }

		allow = false
		editor.undo()
		editor.redo()
		expect(editor.getShape(ids.a)).toBeDefined()
		expect(editor.getShape(ids.b)).toBeUndefined()
		expect({ canUndo: editor.getCanUndo(), canRedo: editor.getCanRedo() }).toEqual(before)

		allow = true
		editor.redo()
		expect(editor.getShape(ids.b)).toBeDefined()
	})

	it('keeps the redo stack when an operation is rejected', () => {
		let allow = true
		const { editor } = setup(() => allow)
		editor.markHistoryStoppingPoint()
		editor.createShapes([{ id: ids.a, type: 'geo' }])
		editor.undo()

		allow = false
		editor.run(() => editor.createShapes([{ id: ids.b, type: 'geo' }]), { history: 'ignore' })
		editor.run(() => {
			editor.createShapes([{ id: ids.b, type: 'geo' }])
			editor.select(ids.b)
		})
		expect(editor.getCanRedo()).toBe(true)

		allow = true
		editor.redo()
		expect(editor.getShape(ids.a)).toBeDefined()
		editor.undo()
		expect(editor.getCurrentPageShapes()).toEqual([])
	})

	it('drops a rejected shape from the selection', () => {
		const { editor } = setup(() => false)
		editor.run(() => {
			editor.createShapes([{ id: ids.a, type: 'geo' }])
			editor.select(ids.a)
		})
		expect(editor.getSelectedShapeIds()).toEqual([])
		expect(editor.getCanUndo()).toBe(false)
	})

	it('puts the current page and the camera back when an operation is rejected', () => {
		let allow = true
		const { editor } = setup(() => allow)
		const firstPageId = editor.getCurrentPageId()
		const secondPageId = PageRecordType.createId('two')
		editor.createPage({ id: secondPageId, name: 'Two' })
		editor.createShapes([{ id: ids.a, type: 'geo' }])
		editor.setCamera({ x: 100, y: 100, z: 1 })

		allow = false
		editor.moveShapesToPage([ids.a], secondPageId)

		expect(editor.getShape(ids.a)!.parentId).toBe(firstPageId)
		expect(editor.getCurrentPageId()).toBe(firstPageId)
		expect(editor.getCamera()).toMatchObject({ x: 100, y: 100, z: 1 })
	})

	it('puts the selection back when an operation is rejected', () => {
		let allow = true
		const { editor } = setup(() => allow)
		const groupId = createShapeId('group')
		editor.createShapes([
			{ id: ids.a, type: 'geo' },
			{ id: ids.b, type: 'geo', x: 200 },
		])
		editor.groupShapes([ids.a, ids.b], { groupId })
		editor.select(ids.a)
		expect(editor.getFocusedGroupId()).toBe(groupId)

		allow = false
		editor.deleteShapes([ids.a])

		expect(editor.getShape(ids.a)).toBeDefined()
		expect(editor.getSelectedShapeIds()).toEqual([ids.a])
		expect(editor.getFocusedGroupId()).toBe(groupId)
	})

	it('tries a rejected user record once, and puts an accepted one back', () => {
		const alice = UserRecordType.create({ id: createUserId('alice'), name: 'Alice' })
		const currentUser = atom<TLUser | null>('currentUser', null)
		let checks = 0
		const editor = new TestEditor(
			{},
			{
				users: { currentUser, resolve: () => computed('resolve', () => null) },
				onBeforeCommit: ({ diff }) => {
					checks++
					return !(alice.id in diff.added)
				},
			}
		)

		currentUser.set(alice)
		expect(editor.store.get(alice.id)).toBeUndefined()
		expect(checks).toBe(1)

		const bob = UserRecordType.create({ id: createUserId('bob'), name: 'Bob' })
		currentUser.set(bob)
		editor.store.mergeRemoteChanges(() => editor.store.remove([bob.id]))
		expect(editor.store.get(bob.id)).toMatchObject({ name: 'Bob' })
	})
})
