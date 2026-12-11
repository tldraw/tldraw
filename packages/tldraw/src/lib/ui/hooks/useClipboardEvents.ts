import {
	Editor,
	FileHelpers,
	TLClipboardWriteInfo,
	TLExternalContentSource,
	VecLike,
	activeElementShouldCaptureKeys,
	assert,
	compact,
	getGlobalDocument,
	isDefined,
	preventDefault,
	uniq,
	useEditor,
	useMaybeEditor,
	useValue,
} from '@tldraw/editor'
import lz from 'lz-string'
import { useCallback, useEffect } from 'react'
import { defaultHandleExternalTextContent } from '../../defaultExternalContentHandlers'
import { TLDRAW_CUSTOM_PNG_MIME_TYPE, getCanonicalClipboardReadType } from '../../utils/clipboard'
import { TLUiEventSource, useUiEvents } from '../context/events'
import { pasteFiles } from './clipboard/pasteFiles'
import { pasteUrl } from './clipboard/pasteUrl'
import { putPastedExternalContent } from './clipboard/putPastedContent'

export { putPastedExternalContent } from './clipboard/putPastedContent'

/**
 * Resolves paste modifier keys into plain-text and position behavior.
 * Alt/Option inverts the paste-at-cursor user preference.
 *
 * @param isShift - Whether the Shift key is pressed (indicates plain text paste)
 * @param isAlt - Whether the Alt/Option key is pressed (inverts paste position preference)
 * @param pasteAtCursorPref - The user's preference for pasting at the cursor (true) or center (false)
 *
 * @internal
 */
export function resolvePasteModifiers(
	isShift: boolean,
	isAlt: boolean,
	pasteAtCursorPref: boolean
) {
	return {
		isPlainText: isShift,
		pasteAtCursor: isAlt ? !pasteAtCursorPref : pasteAtCursorPref,
	}
}

// Expected paste mime types. The earlier in this array they appear, the higher preference we give
// them. For example, we prefer the `web image/png+tldraw` type to plain `image/png` as it does not
// strip some of the extra metadata we write into it.
const expectedPasteFileMimeTypes = [
	TLDRAW_CUSTOM_PNG_MIME_TYPE,
	'image/png',
	'image/jpeg',
	'image/webp',
	'image/svg+xml',
] satisfies string[]

/**
 * Strip HTML tags from a string.
 * @param html - The HTML to strip.
 * @internal
 */
function stripHtml(html: string) {
	// See <https://github.com/developit/preact-markup/blob/4788b8d61b4e24f83688710746ee36e7464f7bbc/src/parse-markup.js#L60-L69>
	const doc = getGlobalDocument().implementation.createHTMLDocument('')
	doc.documentElement.innerHTML = html.trim()
	return doc.body.textContent || doc.body.innerText || ''
}

/**
 * Extract iframe src and dimensions from an HTML string containing an iframe element.
 * Tries width/height HTML attributes first, then falls back to pixel values in the
 * style attribute, then to sensible defaults.
 * Returns null if no valid iframe is found.
 * @internal
 */
export function extractIframeFromHtml(
	html: string
): { src: string; width: number; height: number } | null {
	if (!html.includes('<iframe')) return null
	const doc = new DOMParser().parseFromString(html, 'text/html')
	const iframe = doc.querySelector('iframe')
	if (!iframe) return null
	const src = iframe.getAttribute('src')
	if (!src || !isValidHttpURL(src)) return null

	const attrWidth = parseInt(iframe.getAttribute('width') || '', 10)
	const attrHeight = parseInt(iframe.getAttribute('height') || '', 10)

	let styleWidth = NaN
	let styleHeight = NaN
	const style = iframe.getAttribute('style')
	if (style) {
		const wMatch = style.match(/\bwidth:\s*(\d+)px/)
		const hMatch = style.match(/\bheight:\s*(\d+)px/)
		if (wMatch) styleWidth = parseInt(wMatch[1], 10)
		if (hMatch) styleHeight = parseInt(hMatch[1], 10)
	}

	const width = attrWidth || styleWidth || 425
	const height = attrHeight || styleHeight || 350
	return { src, width, height }
}

/** @public */
export function isValidHttpURL(url: string) {
	try {
		const u = new URL(url)
		return u.protocol === 'http:' || u.protocol === 'https:'
	} catch {
		return false
	}
}

/** @public */
const getValidHttpURLList = (url: string) => {
	const urls = url.split(/[\n\s]/)
	for (const url of urls) {
		try {
			const u = new URL(url)
			if (!(u.protocol === 'http:' || u.protocol === 'https:')) {
				return
			}
		} catch {
			return
		}
	}
	return uniq(urls)
}

const isSvgText = (text: string) => {
	if (/^<svg[\s/>]/.test(text)) return true
	if (!/^(?:<\?xml\s|<!--|<!DOCTYPE\s)/.test(text)) return false

	// Exporters can put comments and a doctype between the XML declaration and the root.
	return new DOMParser().parseFromString(text, 'image/svg+xml').documentElement.tagName === 'svg'
}

/**
 * Get whether to disallow clipboard events.
 *
 * @internal
 */
function areShortcutsDisabled(editor: Editor) {
	return (
		editor.menus.hasAnyOpenMenus() ||
		activeElementShouldCaptureKeys(false, editor.getContainerDocument())
	)
}

/**
 * Handle text pasted into the editor.
 * @param editor - The editor instance.
 * @param data - The text to paste.
 * @param point - The point at which to paste the text.
 * @internal
 */
const handleText = (
	editor: Editor,
	data: string,
	point?: VecLike,
	sources?: TLExternalContentSource[],
	clipboardPasteSource: 'native-event' | 'clipboard-read' = 'native-event'
) => {
	const trimmed = data.trimStart()
	const validUrlList = getValidHttpURLList(data)
	if (validUrlList) {
		if (validUrlList.length === 1) {
			pasteUrl(editor, validUrlList[0], point, sources, clipboardPasteSource)
		} else {
			// A shape can only hold one link, so several links at once always become bookmarks.
			editor.markHistoryStoppingPoint('paste')
			for (const url of validUrlList) {
				putPastedExternalContent(
					editor,
					{ type: 'url', point, url, sources },
					{ source: clipboardPasteSource, point }
				)
			}
		}
	} else if (isValidHttpURL(data)) {
		pasteUrl(editor, data, point, sources, clipboardPasteSource)
	} else if (isSvgText(trimmed)) {
		editor.markHistoryStoppingPoint('paste')
		putPastedExternalContent(
			editor,
			{
				type: 'svg-text',
				text: trimmed,
				point,
				sources,
			},
			{ source: clipboardPasteSource, point }
		)
	} else {
		editor.markHistoryStoppingPoint('paste')
		putPastedExternalContent(
			editor,
			{
				type: 'text',
				text: data,
				point,
				sources,
			},
			{ source: clipboardPasteSource, point }
		)
	}
}

// Start all reads while the browser still grants access to the clipboard.
interface ClipboardThings {
	files: Promise<Blob | null>[]
	strings: { type: string; source: Promise<string> }[]
}

/**
 * Handle a paste using event clipboard data. This is the "original"
 * paste method that uses the clipboard data from the paste event.
 * https://developer.mozilla.org/en-US/docs/Web/API/ClipboardEvent/clipboardData
 *
 * @param editor - The editor
 * @param clipboardData - The clipboard data
 * @param point - The point to paste at
 * @internal
 */
export async function handlePasteFromEventClipboardData(
	editor: Editor,
	clipboardData: DataTransfer,
	point?: VecLike
) {
	// Do not paste while in any editing state
	if (editor.getEditingShapeId() !== null) return

	if (!clipboardData) {
		throw Error('No clipboard data')
	}

	const things: ClipboardThings = { files: [], strings: [] }

	for (const item of Object.values(clipboardData.items)) {
		switch (item.kind) {
			case 'file': {
				things.files.push(Promise.resolve(item.getAsFile()))
				break
			}
			case 'string': {
				// strings can be text or html
				const type =
					item.type === 'text/html' ? 'html' : item.type === 'text/plain' ? 'text' : item.type
				things.strings.push({ type, source: new Promise<string>((r) => item.getAsString(r)) })
				break
			}
		}
	}

	return await handleClipboardThings(editor, things, point, 'native-event')
}

const clipboardApiTextTypes = [
	['text/html', 'html'],
	['text/uri-list', 'url'],
	['text/plain', 'text'],
] as const

/**
 * Handle a paste using items retrieved from the Clipboard API.
 * https://developer.mozilla.org/en-US/docs/Web/API/ClipboardItem
 *
 * @param editor - The editor
 * @param clipboardItems - The clipboard items to handle
 * @param point - The point to paste at
 * @internal
 */
export async function handlePasteFromClipboardApi({
	editor,
	clipboardItems,
	point,
	fallbackFiles,
	clipboardPasteSource,
}: {
	editor: Editor
	clipboardItems: ClipboardItem[]
	point?: VecLike
	fallbackFiles?: File[]
	clipboardPasteSource: 'native-event' | 'clipboard-read'
}) {
	const things: ClipboardThings = { files: [], strings: [] }

	for (const item of clipboardItems) {
		const matchingTypes = expectedPasteFileMimeTypes.filter((t) => item.types.includes(t))
		if (matchingTypes.length > 0) {
			things.files.push(
				(async () => {
					for (const type of matchingTypes) {
						const blob = await item.getType(type)
						// Chrome 147 stable regression: web custom-format blobs come back as
						// 0 bytes when clipboard.read() runs inside a paste event. Fixed in
						// Chrome Canary; expected to ship to stable in a later release. Until
						// then, skip empty payloads and fall back to the next preferred type
						// (usually image/png, which means Cmd+V paste of a tldraw-copied PNG
						// loses the pHYs DPI chunk and pastes at 2x size on affected Chrome
						// stable versions). Right-click Paste continues to work at 1x because
						// that path calls clipboard.read() from a click handler, not a paste
						// event. Remove this workaround when the fix ships to stable.
						// https://issues.chromium.org/issues/505045934
						if (blob.size === 0) continue
						return FileHelpers.rewriteMimeType(blob, getCanonicalClipboardReadType(type))
					}
					return null
				})()
			)
		}

		for (const [mimeType, type] of clipboardApiTextTypes) {
			if (item.types.includes(mimeType)) {
				things.strings.push({
					type,
					source: item.getType(mimeType).then((blob) => FileHelpers.blobToText(blob)),
				})
			}
		}
	}

	// Safari may expose only a filename through clipboard.read() for files copied from Finder.
	if (
		fallbackFiles?.length &&
		things.files.length === 0 &&
		(things.strings.length === 0 ||
			(things.strings.length === 1 && things.strings[0].type === 'text'))
	) {
		things.files = fallbackFiles.map((file) => Promise.resolve(file))
		things.strings = []
	}

	return await handleClipboardThings(editor, things, point, clipboardPasteSource)
}

function pasteIframeEmbed(editor: Editor, html: string, point: VecLike | undefined) {
	const iframeInfo = extractIframeFromHtml(html)
	if (!iframeInfo) return false
	editor.markHistoryStoppingPoint('paste')
	editor.putExternalContent({
		type: 'embed',
		url: iframeInfo.src,
		point,
		embed: {
			width: iframeInfo.width,
			height: iframeInfo.height,
			doesResize: true,
		},
	})
	return true
}

function parseTldrawClipboardData(payload: string): TLExternalContentSource {
	try {
		// Versions 2 and 3 use plain JSON. Older versions compressed the entire payload.
		let json
		try {
			json = JSON.parse(payload)
		} catch {
			const decompressed = lz.decompressFromBase64(payload)
			if (decompressed === null) {
				return {
					type: 'error',
					data: null,
					reason: 'found tldraw data comment but could not parse',
				}
			}
			json = JSON.parse(decompressed)
		}

		if (json.type !== 'application/tldraw') {
			return {
				type: 'error',
				data: json,
				reason: `found tldraw data comment but JSON was of a different type: ${json.type}`,
			}
		}

		if (json.version === 3) {
			// Assets are already encoded, so only the rest of the content is compressed.
			try {
				const otherData = JSON.parse(lz.decompressFromBase64(json.data.otherCompressed) || '{}')
				return { type: 'tldraw', data: { assets: json.data.assets || [], ...otherData } }
			} catch (error) {
				return {
					type: 'error',
					data: json,
					reason: `failed to decompress version 2 clipboard data: ${error}`,
				}
			}
		}

		if (json.version !== 2 && typeof json.data === 'string') {
			return {
				type: 'error',
				data: json,
				reason: 'found tldraw json but data was a string instead of a TLClipboardModel object',
			}
		}

		return { type: 'tldraw', data: json.data }
	} catch {
		return {
			type: 'error',
			data: payload,
			reason: 'found tldraw json but data was a string instead of a TLClipboardModel object',
		}
	}
}

function parseClipboardText(type: string, text: string): TLExternalContentSource {
	const payload = text.match(/<div data-tldraw[^>]*>(.*)<\/div>/)?.[1]
	if (payload) return parseTldrawClipboardData(payload)

	if (type === 'html' || type === 'url') {
		return { type: 'text', data: text, subtype: type }
	}

	try {
		const json = JSON.parse(text)
		if (json.type === 'excalidraw/clipboard') {
			return { type: 'excalidraw', data: json }
		}
		return { type: 'text', data: text, subtype: 'json' }
	} catch {
		return { type: 'text', data: text, subtype: 'text' }
	}
}

async function handleClipboardThings(
	editor: Editor,
	{ files, strings }: ClipboardThings,
	point: VecLike | undefined,
	clipboardPasteSource: 'native-event' | 'clipboard-read'
) {
	const sources = await Promise.all(
		strings.map(async ({ type, source }): Promise<TLExternalContentSource> => {
			try {
				return parseClipboardText(type, await source)
			} catch (error) {
				// A failed read of one format shouldn't prevent pasting the others.
				return { type: 'error', data: null, reason: `error reading clipboard data: ${error}` }
			}
		})
	)

	// Paste files together so they can be placed side by side.
	if (files.length) {
		if (files.length > editor.options.maxFilesAtOnce) throw Error('Too many files')
		return pasteFiles(
			editor,
			compact(await Promise.all(files)),
			point,
			sources,
			clipboardPasteSource
		)
	}

	const drawing =
		sources.find((s) => s.type === 'tldraw') ?? sources.find((s) => s.type === 'excalidraw')
	if (drawing) {
		editor.markHistoryStoppingPoint('paste')
		putPastedExternalContent(
			editor,
			{ type: drawing.type, content: drawing.data, point },
			{ source: clipboardPasteSource, point }
		)
		return
	}

	const textSources = sources.filter((s) => s.type === 'text')
	for (const { subtype, data } of textSources) {
		if (subtype !== 'html' && subtype !== 'text') continue
		if (pasteIframeEmbed(editor, data, point)) return
		if (subtype !== 'html') continue

		// Edge on Windows can represent a copied URL as a single anchor.
		const body = new DOMParser().parseFromString(data, 'text/html').body
		const href =
			body.childElementCount === 1 && body.firstElementChild?.tagName === 'A'
				? body.firstElementChild.getAttribute('href')
				: null
		if (href) return handleText(editor, href, point, sources, clipboardPasteSource)

		const text = stripHtml(data)
		if (!text) continue
		if (!textSources.some((s) => s.subtype !== 'html')) {
			return handleText(editor, text, point, sources, clipboardPasteSource)
		}

		editor.markHistoryStoppingPoint('paste')
		putPastedExternalContent(
			editor,
			{ type: 'text', text, html: data, point, sources },
			{ source: clipboardPasteSource, point }
		)
		return
	}

	const url = textSources.find((s) => s.subtype === 'url')
	if (url) {
		pasteUrl(editor, url.data, point, sources, clipboardPasteSource)
		return
	}

	const text = textSources.find((s) => s.subtype === 'text' && s.data.trim())
	if (text) handleText(editor, text.data, point, sources, clipboardPasteSource)
}

/**
 * When the user copies or cuts, write the contents to the clipboard.
 *
 * @public
 */
export async function handleNativeOrMenuCopy(
	editor: Editor,
	context: TLClipboardWriteInfo = { operation: 'copy', source: 'menu' }
): Promise<boolean> {
	const nav = editor.getContainerWindow().navigator
	let content = await editor.resolveAssetsInContent(
		editor.getContentFromCurrentPage(editor.getSelectedShapeIds())
	)
	if (!content) {
		nav?.clipboard?.writeText?.('')
		return true
	}

	if (editor.options.onBeforeCopyToClipboard) {
		const result = await editor.options.onBeforeCopyToClipboard({ editor, content, ...context })
		if (result === false) return false
		if (result != null) content = result
	}

	// Use versioned clipboard format for better compression
	// Version 3: Don't compress assets, only compress other data
	const { assets, ...otherData } = content
	const clipboardData = {
		type: 'application/tldraw',
		kind: 'content',
		version: 3,
		data: {
			assets: assets || [], // Plain JSON, no compression
			otherCompressed: lz.compressToBase64(JSON.stringify(otherData)), // Only compress non-asset data
		},
	}

	// Don't compress the final structure - just use plain JSON
	const stringifiedClipboard = JSON.stringify(clipboardData)

	if (typeof nav === 'undefined') {
		return true
	}

	// Extract the text from the clipboard
	const textItems = content.shapes
		.map((shape) => {
			const util = editor.getShapeUtil(shape)
			return util.getText(shape)
		})
		.filter(isDefined)

	if (nav.clipboard?.write) {
		const htmlBlob = new Blob([`<div data-tldraw>${stringifiedClipboard}</div>`], {
			type: 'text/html',
		})

		let textContent = textItems.join(' ')

		// This is a bug in chrome android where it won't paste content if
		// the text/plain content is "" so we need to always add an empty
		// space 🤬
		if (textContent === '') {
			textContent = ' '
		}

		const CBI = editor.getContainerWindow().ClipboardItem
		nav.clipboard.write([
			new CBI({
				'text/html': htmlBlob,
				// What is this second blob used for?
				'text/plain': new Blob([textContent], { type: 'text/plain' }),
			}),
		])
	} else if (nav.clipboard?.writeText) {
		nav.clipboard.writeText(`<div data-tldraw>${stringifiedClipboard}</div>`)
	}
	return true
}

async function copyOrCutSelection(
	editor: Editor,
	operation: 'copy' | 'cut',
	source: TLClipboardWriteInfo['source']
) {
	// The native Cmd+X doesn't go through the cut action and its permission checks
	if (operation === 'cut') {
		const ids = editor.getShapeAndDescendantIds(editor.getSelectedShapeIds())
		if (!editor.can('delete-shapes', { shapes: [...ids].map((id) => editor.getShape(id)!) })) {
			return false
		}
	}
	const didCopy = await handleNativeOrMenuCopy(editor, { operation, source })
	if (didCopy && operation === 'cut') {
		editor.markHistoryStoppingPoint('cut')
		editor.deleteShapes(editor.getSelectedShapeIds())
	}
	return didCopy
}

/** @public */
export function useMenuClipboardEvents() {
	const editor = useMaybeEditor()
	const trackEvent = useUiEvents()

	const copy = useCallback(
		async function onCopy(source: TLUiEventSource) {
			assert(editor, 'editor is required for copy')
			if (editor.getSelectedShapeIds().length === 0) return

			if (await copyOrCutSelection(editor, 'copy', 'menu')) {
				trackEvent('copy', { source })
			}
		},
		[editor, trackEvent]
	)

	const cut = useCallback(
		async function onCut(source: TLUiEventSource) {
			if (!editor) return
			if (editor.getSelectedShapeIds().length === 0) return

			if (await copyOrCutSelection(editor, 'cut', 'menu')) {
				trackEvent('cut', { source })
			}
		},
		[editor, trackEvent]
	)

	const paste = useCallback(
		async function onPaste(
			data: DataTransfer | ClipboardItem[],
			source: TLUiEventSource,
			point?: VecLike
		) {
			if (!editor) return
			// If we're editing a shape, or we are focusing an editable input, then
			// we would want the user's paste interaction to go to that element or
			// input instead; e.g. when pasting text into a text shape's content
			if (editor.getEditingShapeId() !== null) return

			const win = editor.getContainerWindow()
			if (Array.isArray(data) && data[0] instanceof win.ClipboardItem) {
				if (
					editor.options.onClipboardPasteRaw?.({
						editor,
						source: 'clipboard-read',
						clipboardItems: data,
						point,
					}) === false
				) {
					trackEvent('paste', { source: 'menu' })
					return
				}
				handlePasteFromClipboardApi({
					editor,
					clipboardItems: data,
					point,
					clipboardPasteSource: 'clipboard-read',
				})
				trackEvent('paste', { source: 'menu' })
			} else {
				const nav = win.navigator
				nav.clipboard.read().then((clipboardItems) => {
					paste(clipboardItems, source, point)
				})
			}
		},
		[editor, trackEvent]
	)

	return {
		copy,
		cut,
		paste,
	}
}

/** @public */
export function useNativeClipboardEvents() {
	const editor = useEditor()
	const ownerDocument = editor.getContainerDocument()
	const trackEvent = useUiEvents()

	const appIsFocused = useValue('editor.isFocused', () => editor.getInstanceState().isFocused, [
		editor,
	])

	useEffect(() => {
		if (!appIsFocused) return
		const canCopyOrCut = () =>
			editor.getSelectedShapeIds().length > 0 &&
			editor.getEditingShapeId() === null &&
			!areShortcutsDisabled(editor)

		const copy = async (e: ClipboardEvent) => {
			if (!canCopyOrCut()) return
			preventDefault(e)

			if (await copyOrCutSelection(editor, 'copy', 'native')) {
				trackEvent('copy', { source: 'kbd' })
			}
		}

		const cut = async (e: ClipboardEvent) => {
			if (!canCopyOrCut()) return
			preventDefault(e)

			if (await copyOrCutSelection(editor, 'cut', 'native')) {
				trackEvent('cut', { source: 'kbd' })
			}
		}

		let disablingMiddleClickPaste = false
		const pointerUpHandler = (e: PointerEvent) => {
			if (e.button === 1) {
				// middle mouse button
				disablingMiddleClickPaste = true
				editor.timers.requestAnimationFrame(() => {
					disablingMiddleClickPaste = false
				})
			}
		}

		// Track native modifier state from the most recent keydown. We use this
		// instead of editor.inputs.getShiftKey() because the editor applies a
		// 150ms delay on modifier release (to prevent physical race conditions
		// with pointer events), which can cause false positives here.
		let nativeShiftKey = false
		const trackModifiers = (e: KeyboardEvent) => {
			nativeShiftKey = e.shiftKey
		}

		const paste = (e: ClipboardEvent) => {
			if (disablingMiddleClickPaste) {
				editor.markEventAsHandled(e)
				return
			}

			// If we're editing a shape, or we are focusing an editable input, then
			// we would want the user's paste interaction to go to that element or
			// input instead; e.g. when pasting text into a text shape's content
			if (editor.getEditingShapeId() !== null || areShortcutsDisabled(editor)) return

			// Cmd+Shift+V / Ctrl+Shift+V = paste as plain text (no formatting).
			// If there's no plain text on the clipboard (e.g., a copied PNG), fall
			// through to the normal paste handler so the file still gets pasted.
			if (nativeShiftKey) {
				const text = e.clipboardData?.getData('text/plain')
				if (text?.trim()) {
					preventDefault(e)
					// Skips putExternalContent, which checks readonly and create-shapes
					if (editor.getIsReadonly() || !editor.can('create-shapes')) return
					const point = editor.user.getIsPasteAtCursorMode()
						? editor.inputs.getCurrentPagePoint()
						: editor.getViewportPageBounds().center
					editor.markHistoryStoppingPoint('paste')
					defaultHandleExternalTextContent(editor, { text, point })
					trackEvent('paste', { source: 'kbd' })
					return
				}
			}

			// Cmd+V: paste at center by default, or at cursor when the preference is on.
			// (Cmd+Option+V and Cmd+Shift+Option+V are handled as actions in actions.tsx
			// because the browser only fires paste events for Cmd+V and Cmd+Shift+V.)
			const point = editor.user.getIsPasteAtCursorMode()
				? editor.inputs.getCurrentPagePoint()
				: undefined

			if (
				editor.options.onClipboardPasteRaw?.({
					editor,
					source: 'native-event',
					event: e,
					clipboardData: e.clipboardData,
					point,
				}) === false
			) {
				preventDefault(e)
				trackEvent('paste', { source: 'kbd' })
				return
			}

			const pasteFromEvent = () => {
				if (e.clipboardData) {
					handlePasteFromEventClipboardData(editor, e.clipboardData, point)
				}
			}

			// if we can read from the clipboard API, we want to try using that first. that allows
			// us to access most things, and doesn't strip out metadata added to tldraw's own
			// copy-as-png features - so copied shapes come back in at the correct size.
			const win = editor.getContainerWindow()
			const nav = win.navigator
			if (nav.clipboard?.read) {
				// We can't read files from the filesystem using the clipboard API though - they'll
				// just come in as the file names instead. So we'll use the clipboard event's files
				// as a fallback - if we only got text, but do have files, we use those instead.
				const fallbackFiles = Array.from(e.clipboardData?.files || [])
				nav.clipboard.read().then(
					(clipboardItems) => {
						if (Array.isArray(clipboardItems) && clipboardItems[0] instanceof win.ClipboardItem) {
							handlePasteFromClipboardApi({
								editor,
								clipboardItems,
								point,
								fallbackFiles,
								clipboardPasteSource: 'native-event',
							})
						}
					},
					() => {
						// if reading from the clipboard fails, try to use the event clipboard data
						pasteFromEvent()
					}
				)
			} else {
				pasteFromEvent()
			}

			preventDefault(e)
			trackEvent('paste', { source: 'kbd' })
		}

		ownerDocument?.addEventListener('copy', copy)
		ownerDocument?.addEventListener('cut', cut)
		ownerDocument?.addEventListener('paste', paste)
		ownerDocument?.addEventListener('pointerup', pointerUpHandler)
		ownerDocument?.addEventListener('keydown', trackModifiers, true)
		ownerDocument?.addEventListener('keyup', trackModifiers, true)

		return () => {
			ownerDocument?.removeEventListener('copy', copy)
			ownerDocument?.removeEventListener('cut', cut)
			ownerDocument?.removeEventListener('paste', paste)
			ownerDocument?.removeEventListener('pointerup', pointerUpHandler)
			ownerDocument?.removeEventListener('keydown', trackModifiers, true)
			ownerDocument?.removeEventListener('keyup', trackModifiers, true)
		}
	}, [editor, trackEvent, appIsFocused, ownerDocument])
}
