// @vitest-environment jsdom
import { Editor, createTLStore, defaultBindingUtils, defaultShapeUtils } from 'tldraw'
import { expect, test, vi } from 'vitest'
import { shapeSample } from './editor'

test('resize delivers the initial board to listeners before the first edit', ({
	onTestFinished,
}) => {
	// Immediate test-mode listeners would flush the board even without the fixture fix.
	vi.stubGlobal('__FORCE_RAF_IN_TESTS__', true)
	onTestFinished(() => {
		vi.unstubAllGlobals()
	})
	const utils = { shapeUtils: defaultShapeUtils, bindingUtils: defaultBindingUtils }
	const editor = new Editor({
		...utils,
		store: createTLStore(utils),
		tools: [],
		getContainer: () => document.body,
	})
	onTestFinished(() => editor.dispose())

	const changes: number[] = []
	editor.store.listen(({ changes: { added } }) => changes.push(Object.keys(added).length), {
		scope: 'document',
	})
	const sample = shapeSample(editor, 4, 'resize shapes')
	sample.setup()
	expect(changes).toEqual([4])
	sample.run()
	sample.check()
})
