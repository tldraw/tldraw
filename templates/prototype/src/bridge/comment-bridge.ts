import {
	getCommentThreads,
	getLiveCommentThreads,
	getLiveComments,
	putCommentRecords,
	resolveThread,
	richTextToPlaintext,
} from '@tldraw/commenting'
import { Editor, createComment, toRichText } from 'tldraw'
import { SCREEN_TYPE, ScreenShape } from '../canvas/screen-shape'

const JSON_HEADERS = { 'Content-Type': 'application/json' }
import { getScreen } from '../screens/registry'

const PUSH_DELAY_MS = 500
const POLL_MS = 2000

/** The open threads, in the shape an agent reads from `.design/comments.json`. */
function openThreads(editor: Editor) {
	const comments = getLiveComments(editor)
	return getLiveCommentThreads(editor)
		.filter((thread) => !thread.resolved)
		.map((thread) => {
			const shape =
				thread.anchor.type === 'shape' ? editor.getShape(thread.anchor.shapeId) : undefined
			const screen =
				shape?.type === SCREEN_TYPE ? getScreen((shape as ScreenShape).props.screenId) : undefined
			return {
				threadId: thread.id,
				page: editor.getPage(thread.pageId)?.name,
				screenId: screen?.id ?? null,
				source: screen?.source ?? null,
				comments: comments
					.filter((comment) => comment.threadId === thread.id)
					.sort((a, b) => a.createdAt - b.createdAt)
					.map((comment) => ({
						author: comment.authorId,
						text: richTextToPlaintext(comment.body),
						at: new Date(comment.createdAt).toISOString(),
					})),
			}
		})
}

/**
 * Mirrors open comment threads to the dev server, and applies resolutions an agent posts back.
 * Only runs in development, where the design bridge exists. Returns a cleanup function.
 */
export function startCommentBridge(editor: Editor) {
	if (!import.meta.env.DEV) return () => {}

	let lastPushed = ''
	let timer: ReturnType<typeof setTimeout> | undefined

	const push = () => {
		const body = JSON.stringify({ threads: openThreads(editor) })
		if (body === lastPushed) return
		lastPushed = body
		fetch('/__design/comments', { method: 'POST', headers: JSON_HEADERS, body }).catch(() => {})
	}

	const stopListening = editor.store.listen(
		() => {
			clearTimeout(timer)
			timer = setTimeout(push, PUSH_DELAY_MS)
		},
		{ scope: 'document' }
	)
	push()

	const poll = setInterval(async () => {
		const response = await fetch('/__design/resolutions').catch(() => null)
		if (!response?.ok) return
		const { resolutions } = (await response.json()) as {
			resolutions: { threadId: string; note: string }[]
		}
		for (const { threadId, note } of resolutions) {
			const thread = getCommentThreads(editor).find((t) => t.id === threadId)
			if (!thread || thread.resolved) continue
			if (note) {
				putCommentRecords(editor, [
					createComment({
						threadId: thread.id,
						pageId: thread.pageId,
						authorId: 'agent',
						body: toRichText(note),
					}),
				])
			}
			resolveThread(editor, thread, 'agent')
		}
	}, POLL_MS)

	return () => {
		stopListening()
		clearTimeout(timer)
		clearInterval(poll)
	}
}
