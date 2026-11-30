import { Editor, openWindow, T } from '@tldraw/editor'

/**
 * How {@link openLink} treats a link. See {@link getLinkOpenPolicy}.
 *
 * @public
 */
export type TLLinkOpenPolicy = 'open' | 'confirm' | 'block'

/**
 * Decide how a link from a shape or rich text should be opened.
 *
 * - `open`: a relative link, or a link whose protocol is in the editor's
 *   {@link @tldraw/editor#TldrawOptions.trustedLinkProtocols} (by default web and mailto links and
 *   links into well-known apps).
 * - `confirm`: any other link that `T.linkUrl` accepts, such as an app we don't know. Ask the
 *   user before opening it.
 * - `block`: anything `T.linkUrl` rejects. Stored records are validated, but a link can also
 *   come from rendered rich text or a custom shape, so check again here.
 *
 * @public
 */
export function getLinkOpenPolicy(editor: Editor, url: string): TLLinkOpenPolicy {
	if (!url || !T.linkUrl.isValid(url)) return 'block'
	if (url.startsWith('/') || url.startsWith('./')) return 'open'
	const protocol = new URL(url).protocol
	return editor.options.trustedLinkProtocols.some((p) => normalizeProtocol(p) === protocol)
		? 'open'
		: 'confirm'
}

// `URL.protocol` is lowercase with a trailing colon; accept `'VSCode'` or `'vscode'` too.
function normalizeProtocol(protocol: string) {
	const lower = protocol.trim().toLowerCase()
	return lower.endsWith(':') ? lower : `${lower}:`
}

/**
 * Open a user-provided link in a new window, following {@link getLinkOpenPolicy}. Links that need
 * confirming emit a `confirm-open-link` event, which the default UI answers with a dialog. With no
 * listener for that event (for example with `hideUi`), those links are not opened. To handle them
 * yourself, add a listener that asks the user and calls `openWindow(url, '_blank')` if they agree.
 *
 * @public
 */
export function openLink(editor: Editor, url: string) {
	switch (getLinkOpenPolicy(editor, url)) {
		case 'open':
			openWindow(url, '_blank')
			return
		case 'confirm':
			if (editor.listenerCount('confirm-open-link') > 0) {
				editor.emit('confirm-open-link', { url })
			} else {
				console.warn(
					`Not opening ${url}: links into unknown apps need confirming, and nothing is listening for the editor's confirm-open-link event. Add a listener with editor.on('confirm-open-link', ({ url }) => ...) to ask the user, or render the default tldraw UI.`
				)
			}
			return
		case 'block':
			return
	}
}
