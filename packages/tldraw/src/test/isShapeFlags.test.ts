import {
	Group2d,
	PageRecordType,
	TLShapeId,
	atom,
	computed,
	createShapeId,
	react,
	transaction,
} from '@tldraw/editor'
import { TestEditor } from './TestEditor'

let editor: TestEditor
const ids = Array.from({ length: 6 }, (_, i) => createShapeId('s' + i))

beforeEach(() => {
	editor = new TestEditor()
	editor.createShapes(ids.map((id, i) => ({ id, type: 'geo', x: i * 150, y: 0 })))
})

function expectFlagsToMatchGetters() {
	const selected = editor.getSelectedShapeIds()
	const flags = (id: TLShapeId) => ({
		id,
		editing: editor.isShapeEditing(id),
		hovered: editor.isShapeHovered(id),
		selected: editor.isShapeSelected(id),
		onlySelected: editor.isShapeOnlySelected(id),
		erasing: editor.isShapeErasing(id),
		hinting: editor.isShapeHinting(id),
	})
	const getters = (id: TLShapeId) => ({
		id,
		editing: editor.getEditingShapeId() === id,
		hovered: editor.getHoveredShapeId() === id,
		selected: selected.includes(id),
		onlySelected: editor.getOnlySelectedShapeId() === id,
		erasing: editor.getErasingShapeIds().includes(id),
		hinting: editor.getHintingShapeIds().includes(id),
	})
	expect(ids.map(flags)).toEqual(ids.map(getters))
}

it('agrees with the page state getters through a random sequence of changes', () => {
	const page2 = PageRecordType.createId('page2')
	editor.createPage({ id: page2, name: 'Page 2' })
	let seed = 1
	const rand = (n: number) => (((seed = (seed * 16807) % 2147483647) % n) + n) % n
	const pick = () => ids[rand(ids.length)]

	// Read every flag once up front so later changes go through the subscribed path.
	expectFlagsToMatchGetters()

	for (let i = 0; i < 300; i++) {
		switch (rand(10)) {
			case 0:
				editor.select(pick())
				break
			case 1:
				editor.select(pick(), pick(), pick())
				break
			case 2:
				editor.setHoveredShape(rand(3) ? pick() : null)
				break
			case 3:
				editor.setEditingShape(rand(2) ? pick() : null)
				break
			case 4:
				editor.setErasingShapes(rand(2) ? [pick(), pick()] : [])
				break
			case 5:
				editor.setHintingShapes(rand(2) ? [pick()] : [])
				break
			case 6:
				editor.setCurrentPage(editor.getCurrentPageId() === page2 ? editor.getPages()[0].id : page2)
				break
			case 7:
				editor.undo()
				break
			case 8:
				editor.redo()
				break
			case 9:
				editor.selectNone()
				break
		}
		expectFlagsToMatchGetters()
	}
})

it('notifies only the shapes whose answer changed', () => {
	const runs = new Map<TLShapeId, number>()
	const stops = ids.map((id) =>
		react('reader ' + id, () => {
			editor.isShapeHovered(id)
			editor.isShapeSelected(id)
			runs.set(id, (runs.get(id) ?? 0) + 1)
		})
	)
	runs.clear()

	editor.setHoveredShape(ids[0])
	editor.setHoveredShape(ids[1])
	editor.select(ids[2])

	expect(Object.fromEntries(runs)).toEqual({ [ids[0]]: 2, [ids[1]]: 1, [ids[2]]: 1 })
	stops.forEach((s) => s())
})

it('reads the new value inside the transaction that changed it', () => {
	editor.isShapeSelected(ids[3])
	editor.run(() => {
		editor.select(ids[3])
		expect(editor.isShapeSelected(ids[3])).toBe(true)
		expect(editor.isShapeOnlySelected(ids[3])).toBe(true)
	})
})

it('loads a stored board with bound arrows', () => {
	const arrow = createShapeId('arrow')
	editor.createShape({ id: arrow, type: 'arrow', x: 50, y: 50, props: { end: { x: 200, y: 0 } } })
	editor.createBindings([
		{ type: 'arrow', fromId: arrow, toId: ids[0], props: { terminal: 'start' } },
		{ type: 'arrow', fromId: arrow, toId: ids[1], props: { terminal: 'end' } },
	])
	editor.setEditingShape(arrow)

	const loaded = new TestEditor({}, { snapshot: editor.getSnapshot() })
	// Loading clears editing state, so the label geometry for an empty label is gone.
	expect(loaded.isShapeEditing(arrow)).toBe(false)
	expect(loaded.getShapeGeometry<Group2d>(arrow).children.some((c) => c.isLabel)).toBe(false)
})

it('updates cached geometry inside the transaction that starts editing', () => {
	const arrow = createShapeId('arrow')
	editor.createShape({ id: arrow, type: 'arrow', x: 0, y: 300, props: { end: { x: 200, y: 0 } } })
	const labels = () =>
		editor.getShapeGeometry<Group2d>(arrow).children.filter((child) => child.isLabel).length
	expect(labels()).toBe(0)
	editor.run(() => {
		editor.select(arrow)
		editor.setEditingShape(arrow)
		expect(labels()).toBe(1)
	})
})

it('a computed over isShapeHovered is correct after a rolled-back transaction', () => {
	const id = ids[0]
	const hovered = computed('hovered', () => editor.isShapeHovered(id))
	const inside: boolean[] = []
	transaction((rollback) => {
		editor.setHoveredShape(id)
		inside.push(hovered.get())
		editor.setHoveredShape(null)
		inside.push(hovered.get())
		rollback()
	})
	expect({ inside, after: hovered.get() }).toEqual({ inside: [true, false], after: false })
})

it('an observed computed over isShapeHovered is fresh inside the reaction that hovers', () => {
	const id = ids[0]
	const hovered = computed('hovered', () => editor.isShapeHovered(id))
	const stopObserving = react('observe', () => hovered.get())
	const trigger = atom('trigger', false)
	const seen: boolean[][] = []
	const stopHovering = react('hover', () => {
		if (!trigger.get()) return
		editor.setHoveredShape(id)
		seen.push([editor.getHoveredShapeId() === id, hovered.get()])
	})
	trigger.set(true)
	stopHovering()
	stopObserving()
	expect(seen[0]).toEqual([true, true])
})
