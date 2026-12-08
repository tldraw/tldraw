import { TestEditor } from '../TestEditor'
it('applies color scheme preferences to the editor', () => {
	const editor = new TestEditor()
	const original = editor.user.getUserPreferences().colorScheme
	try {
		editor.user.updateUserPreferences({ colorScheme: 'dark' })
		expect(editor.user.getIsDarkMode()).toBe(true)
		editor.user.updateUserPreferences({ colorScheme: 'light' })
		expect(editor.user.getIsDarkMode()).toBe(false)
	} finally {
		editor.user.updateUserPreferences({ colorScheme: original })
		editor.dispose()
	}
})
