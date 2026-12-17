import { Editor, getSnapshot, loadSnapshot } from 'tldraw'

/** Writes the board to `boards/main.tldr` in this repo, so a commit publishes it. Dev only. */
export async function saveBoardToRepo(editor: Editor) {
	const response = await fetch('/__design/board', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(getSnapshot(editor.store)),
	})
	if (!response.ok) throw new Error(`Save failed: HTTP ${response.status}`)
}

/** Loads `boards/main.tldr` into an empty board. Returns whether it loaded anything. */
export async function loadBoardFromRepo(editor: Editor) {
	if (!import.meta.env.DEV) return false
	if (editor.getCurrentPageShapeIds().size > 0) return false
	const response = await fetch('/__design/board').catch(() => null)
	if (!response?.ok) return false
	loadSnapshot(editor.store, await response.json())
	return true
}
