import { createTLStore } from '../config/createTLStore'
import { Editor } from '../editor/Editor'

let editor: Editor

beforeEach(() => {
	editor = new Editor({
		shapeUtils: [],
		bindingUtils: [],
		tools: [],
		store: createTLStore({ shapeUtils: [], bindingUtils: [] }),
		getContainer: () => document.body,
	})
})

afterEach(() => {
	editor.dispose()
})

describe('user', () => {
	it('starts in light mode', () => {
		expect(editor.user.getIsDarkMode()).toBe(false)
	})

	it('switches to dark mode when the color scheme is set to dark', () => {
		editor.user.updateUserPreferences({ colorScheme: 'dark' })
		expect(editor.user.getIsDarkMode()).toBe(true)
	})
})
