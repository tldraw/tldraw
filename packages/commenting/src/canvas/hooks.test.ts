import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
	commentSchemaRecords,
	createComment,
	createCommentReaction,
	createCommentThread,
	createTLSchema,
	createTLStore,
	defaultBindingUtils,
	defaultShapeUtils,
	defaultTools,
	Editor,
	EditorContext,
	toRichText,
} from 'tldraw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CommentsListProps } from '../ui/comments-list'
import { putCommentRecords } from './comment-mutations'
import { summarizeReactions, useCommentReactions } from './comment-reactions'
import { CanvasCommentsSidebar } from './comments-sidebar'
import { getCommentsByThread } from './hooks'
import { commentsSidebarOpen } from './state'

vi.mock('tldraw', async (importOriginal) => ({
	...(await importOriginal<typeof import('tldraw')>()),
	EditorPortal: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('./license', () => ({ useCommentingEnabled: () => true }))
vi.mock('../ui/comments-list', () => ({
	CommentsList: ({ items }: CommentsListProps) => items.map((item) => item.preview).join(', '),
}))

let editors: Editor[] = []

afterEach(() => {
	for (const editor of editors) editor.dispose()
	editors = []
})

function makeEditor(): Editor {
	const editor = new Editor({
		store: createTLStore({ schema: createTLSchema({ records: commentSchemaRecords }) }),
		shapeUtils: defaultShapeUtils,
		bindingUtils: defaultBindingUtils,
		tools: defaultTools,
		getContainer: () => document.body,
	})
	editors.push(editor)
	return editor
}

function makeThreadWithComment(editor: Editor, text: string) {
	const pageId = editor.getCurrentPageId()
	const thread = createCommentThread({
		pageId,
		anchor: { type: 'point', x: 0, y: 0 },
		createdBy: 'user1',
	})
	const comment = createComment({
		threadId: thread.id,
		pageId,
		authorId: 'user1',
		body: toRichText(text),
	})
	return { thread, comment }
}

describe('getCommentsByThread', () => {
	it('groups live comments by thread, oldest first', () => {
		const editor = makeEditor()
		const { thread, comment } = makeThreadWithComment(editor, 'first')
		const reply = createComment({
			threadId: thread.id,
			pageId: editor.getCurrentPageId(),
			authorId: 'user2',
			body: toRichText('second'),
			now: comment.createdAt + 1,
		})
		const other = makeThreadWithComment(editor, 'another thread')
		const deleted = createComment({
			threadId: thread.id,
			pageId: thread.pageId,
			authorId: 'user1',
			body: toRichText('deleted'),
		})
		// Inserted newest-first to prove the grouping sorts by createdAt rather than store order.
		putCommentRecords(editor, [
			thread,
			reply,
			other.thread,
			other.comment,
			{ ...deleted, isDeleted: true },
			comment,
		])
		expect(getCommentsByThread(editor).get()).toEqual(
			new Map([
				[thread.id, [comment, reply]],
				[other.thread.id, [other.comment]],
			])
		)
	})

	it("reuses a thread's array when another thread's comments change", () => {
		const editor = makeEditor()
		const a = makeThreadWithComment(editor, 'thread a')
		const b = makeThreadWithComment(editor, 'thread b')
		putCommentRecords(editor, [a.thread, a.comment, b.thread, b.comment])

		const byThread = getCommentsByThread(editor)
		const before = byThread.get()

		const replyToB = createComment({
			threadId: b.thread.id,
			pageId: editor.getCurrentPageId(),
			authorId: 'user2',
			body: toRichText('reply'),
			now: b.comment.createdAt + 1,
		})
		putCommentRecords(editor, [replyToB])
		const after = byThread.get()

		expect(after).not.toBe(before)
		// The unchanged thread keeps its exact array, so its subscribers don't re-render...
		expect(after.get(a.thread.id)).toBe(before.get(a.thread.id))
		// ...while the changed thread gets a fresh one with the reply in place.
		expect(after.get(b.thread.id)).not.toBe(before.get(b.thread.id))
		expect(after.get(b.thread.id)).toEqual([b.comment, replyToB])
	})
})

it('scopes a reaction tally to the requested comment even within the same thread', () => {
	const editor = makeEditor()
	const { thread, comment } = makeThreadWithComment(editor, 'first')
	const reply = createComment({
		threadId: thread.id,
		pageId: thread.pageId,
		authorId: 'user2',
		body: toRichText('second'),
	})
	const shared = { threadId: thread.id, pageId: thread.pageId, userId: 'user1' }
	putCommentRecords(editor, [
		thread,
		comment,
		reply,
		createCommentReaction({ ...shared, commentId: comment.id, emoji: '👍' }),
		createCommentReaction({ ...shared, commentId: reply.id, emoji: '🎉' }),
	])
	const report = vi.fn()
	function Tally() {
		const reactions = useCommentReactions(editor, comment.id)
		report(summarizeReactions(reactions, 'user1'))
		return null
	}
	renderToStaticMarkup(createElement(Tally))
	expect(report).toHaveBeenCalledWith([
		{ emoji: '👍', count: 1, active: true, reactors: [{ name: 'Someone', you: true }] },
	])
})

it('moves the older thread ahead in the sidebar when it gets a new reply', () => {
	const editor = makeEditor()
	const older = makeThreadWithComment(editor, 'Older')
	const newer = makeThreadWithComment(editor, 'Newer')
	putCommentRecords(editor, [
		newer.thread,
		older.thread,
		{ ...newer.comment, createdAt: 200 },
		{ ...older.comment, createdAt: 100 },
	])
	commentsSidebarOpen.set(editor, true)
	const sidebar = () =>
		renderToStaticMarkup(
			createElement(
				EditorContext.Provider,
				{ value: editor },
				createElement(CanvasCommentsSidebar, {
					currentUserId: 'user1',
					resolveAuthor: () => ({ name: 'Ada' }),
				})
			)
		)
	expect(sidebar()).toContain('Newer, Older')
	const reply = createComment({
		threadId: older.thread.id,
		pageId: older.thread.pageId,
		authorId: 'user2',
		body: toRichText('Reply'),
		now: 300,
	})
	putCommentRecords(editor, [reply])
	expect(sidebar()).toContain('Older, Newer')
})
