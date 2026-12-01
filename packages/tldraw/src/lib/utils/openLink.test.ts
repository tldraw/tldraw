import { TestEditor } from '../../test/TestEditor'
import { getLinkOpenPolicy, openLink } from './openLink'

describe('getLinkOpenPolicy', () => {
	let editor: TestEditor
	beforeEach(() => {
		editor = new TestEditor()
	})

	it.each([
		'https://tldraw.com',
		'HTTP://tldraw.com',
		'mailto:hello@tldraw.com',
		'/relative/path',
		'./relative/path',
		'vscode://file/src/index.ts',
		'Slack://channel?id=1',
		'figma:design/123',
	])('opens %j', (url) => {
		expect(getLinkOpenPolicy(editor, url)).toBe('open')
	})

	it('still accepts the 5.6.2 getLinkOpenPolicy(url) call, using the default trusted protocols', () => {
		/* oxlint-disable typescript/no-deprecated -- covers the deprecated 5.6.2 signature */
		expect(getLinkOpenPolicy('https://tldraw.com')).toBe('open')
		expect(getLinkOpenPolicy('chatgpt://chat/123')).toBe('confirm')
		expect(getLinkOpenPolicy('javascript:alert(1)')).toBe('block')
		/* oxlint-enable typescript/no-deprecated */
	})

	it.each(['chatgpt://chat/123', 'ChatGPT://chat/123', 'tel:5551234', 'some-new-app://thing'])(
		'asks before opening an unknown app link: %j',
		(url) => {
			expect(getLinkOpenPolicy(editor, url)).toBe('confirm')
		}
	)

	it.each([
		'',
		'javascript:alert(1)',
		'JavaScript:alert(1)',
		'data:text/html,hi',
		'file:///etc',
		'ms-msdt:x',
		'localhost:3000',
		'not a url',
	])('blocks %j', (url) => {
		expect(getLinkOpenPolicy(editor, url)).toBe('block')
	})

	it('trusts the protocols in the trustedLinkProtocols option', () => {
		editor = new TestEditor({ options: { trustedLinkProtocols: ['https:', 'ChatGPT'] } })
		expect(getLinkOpenPolicy(editor, 'chatgpt://chat/123')).toBe('open')
		expect(getLinkOpenPolicy(editor, 'https://tldraw.com')).toBe('open')
		expect(getLinkOpenPolicy(editor, 'http://tldraw.com')).toBe('confirm')
		expect(getLinkOpenPolicy(editor, 'vscode://file/src/index.ts')).toBe('confirm')
		expect(getLinkOpenPolicy(editor, '/relative/path')).toBe('open')
	})

	it('still blocks unsafe links listed in trustedLinkProtocols', () => {
		editor = new TestEditor({ options: { trustedLinkProtocols: ['javascript:', 'data:'] } })
		expect(getLinkOpenPolicy(editor, 'javascript:alert(1)')).toBe('block')
		expect(getLinkOpenPolicy(editor, 'data:text/html,hi')).toBe('block')
	})
})

describe('openLink', () => {
	let editor: TestEditor
	let open: ReturnType<typeof vi.spyOn>

	beforeEach(() => {
		editor = new TestEditor()
		open = vi.spyOn(window, 'open').mockImplementation(() => null)
	})

	afterEach(() => {
		open.mockRestore()
	})

	it('opens a trusted link straight away', () => {
		const onConfirm = vi.fn()
		editor.on('confirm-open-link', onConfirm)
		openLink(editor, 'vscode://file/src/index.ts')
		expect(open).toHaveBeenCalledWith('vscode://file/src/index.ts', '_blank', 'noopener noreferrer')
		expect(onConfirm).not.toHaveBeenCalled()
	})

	it('asks the listener to confirm an unknown app link instead of opening it', () => {
		const onConfirm = vi.fn()
		editor.on('confirm-open-link', onConfirm)
		openLink(editor, 'chatgpt://chat/123')
		expect(onConfirm).toHaveBeenCalledWith({ url: 'chatgpt://chat/123' })
		expect(open).not.toHaveBeenCalled()
	})

	it('does not open an unknown app link when nothing can confirm it', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		openLink(editor, 'chatgpt://chat/123')
		expect(open).not.toHaveBeenCalled()
		expect(warn).toHaveBeenCalled()
		warn.mockRestore()
	})

	it('never opens a blocked link', () => {
		const onConfirm = vi.fn()
		editor.on('confirm-open-link', onConfirm)
		openLink(editor, 'javascript:alert(1)')
		expect(open).not.toHaveBeenCalled()
		expect(onConfirm).not.toHaveBeenCalled()
	})
})
