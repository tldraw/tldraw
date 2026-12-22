import { Editor, EditorAtom } from '@tldraw/editor'

/** @internal */
export const backToContentSuppressed = new EditorAtom('backToContentSuppressed', () => false)
const suppressTimeout = new EditorAtom<number | null>('backToContentSuppressTimeout', () => null)

/**
 * Hide the "back to content" helper button right away, regardless of where the
 * camera currently is. This is used when the user has explicitly chosen to
 * navigate back to the content (e.g. via the "move focus to canvas" button): the
 * button should disappear on intent rather than waiting for the camera animation
 * to physically bring a shape back into the viewport. The button falls back to
 * its normal reactive logic after `durationMs`, by which point the camera has
 * arrived and the content is visible.
 * @internal
 */
export function suppressBackToContent(editor: Editor, durationMs: number) {
	backToContentSuppressed.set(editor, true)
	// Cancel any pending timeout so an earlier (shorter) timer can't clear the
	// suppression while a newer camera animation is still running.
	const pending = suppressTimeout.get(editor)
	if (pending !== null) clearTimeout(pending)
	const id = editor.timers.setTimeout(() => {
		backToContentSuppressed.set(editor, false)
		suppressTimeout.set(editor, null)
	}, durationMs)
	suppressTimeout.set(editor, id)
}
