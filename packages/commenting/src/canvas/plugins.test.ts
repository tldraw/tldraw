import {
	approximateTextMeasurementPlugin,
	commandsCapability,
	createCommentThread,
	createCorePlugins,
	createEditor,
	createShapeId,
	createTLSchemaFromPlugins,
	createTLStore,
	defaultShapePlugins,
	defaultToolPlugins,
	definePlugin,
	Editor,
	TLPlugin,
} from 'tldraw'
import { afterEach, describe, expect, it } from 'vitest'
import { registerCommentAnchorLifecycle } from './anchor-lifecycle'
import { putCommentRecords } from './comment-mutations'
import { getCommentThreads } from './comment-store'
import { getCommentingOptions } from './options'
import { commentingHostCapability, commentingPlugin } from './plugins'
import { commentsHidden } from './state'

const editors: Editor[] = []
afterEach(() => {
	for (const editor of editors.splice(0)) editor.dispose()
})

function hostPlugin(userId: string | null) {
	return definePlugin({
		id: 'testHost',
		provides: { host: commentingHostCapability },
		setup: () => ({
			host: { getContext: () => ({ currentUserId: userId, resolveAuthor: () => undefined }) },
		}),
	})
}

function makeEditor(...plugins: TLPlugin[]) {
	const editor = createEditor({
		plugins: [
			...createCorePlugins(),
			approximateTextMeasurementPlugin(),
			...defaultShapePlugins,
			...defaultToolPlugins,
			...plugins,
		],
		getContainer: () => document.body,
	})
	editors.push(editor)
	return editor
}

function shapeWithThread(editor: Editor) {
	const shapeId = createShapeId()
	editor.createShape({ id: shapeId, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } })
	const thread = createCommentThread({
		pageId: editor.getCurrentPageId(),
		anchor: { type: 'shape', shapeId, x: 0.5, y: 0.5, isPrecise: true },
		createdBy: 'me',
	})
	putCommentRecords(editor, [thread])
	return { shapeId, threadId: thread.id }
}

describe('commentingPlugin', () => {
	it('adds the comment record types to the store, and to a schema built from the plugins', () => {
		const plugins = [commentingPlugin()]
		const editor = makeEditor(...plugins)
		expect(Object.keys(editor.store.schema.types)).toContain('comment-thread')
		expect(Object.keys(createTLSchemaFromPlugins(plugins).types)).toContain('comment')
	})

	it('keeps threads alive when their shape is deleted, with no comments UI mounted', () => {
		const editor = makeEditor(commentingPlugin())
		const { shapeId, threadId } = shapeWithThread(editor)
		editor.deleteShapes([shapeId])
		expect(getCommentThreads(editor).find((t) => t.id === threadId)?.anchor.type).toBe('point')
	})

	it('writes each thread once when the view registers the anchor rules too', () => {
		const editor = makeEditor(commentingPlugin())
		const disposeView = registerCommentAnchorLifecycle(editor)
		const { shapeId, threadId } = shapeWithThread(editor)
		let threadWrites = 0
		const stop = editor.sideEffects.registerAfterChangeHandler(
			'comment-thread' as any,
			(_, next) => {
				if ((next.id as string) === threadId) threadWrites++
			}
		)
		editor.deleteShapes([shapeId])
		stop()
		expect(threadWrites).toBe(1)

		// The plugin's rules stay when the view's registration goes.
		disposeView()
		editor.undo()
		editor.deleteShapes([shapeId])
		expect(getCommentThreads(editor).find((t) => t.id === threadId)?.anchor.type).toBe('point')
	})

	it('configures the comment tool with its options', () => {
		const editor = makeEditor(commentingPlugin({ enableRegions: true }))
		expect(getCommentingOptions(editor).enableRegions).toBe(true)
	})

	it('runs the comment commands, and lets a viewer of a readonly file comment', () => {
		const editor = makeEditor(commentingPlugin(), hostPlugin('me'))
		const commands = editor.plugins.get(commandsCapability)
		editor.updateInstanceState({ isReadonly: true })
		expect(commands.run('comment')).toBe(true)
		expect(editor.getCurrentToolId()).toBe('comment')
		expect(commands.run('toggle-comments')).toBe(true)
		expect(commentsHidden.get(editor)).toBe(true)
	})

	it('does not let a viewer who is not signed in comment', () => {
		const editor = makeEditor(commentingPlugin(), hostPlugin(null))
		expect(editor.plugins.get(commandsCapability).can('comment')).toBe(false)
	})

	it('needs a store whose schema has the comment records', () => {
		expect(() =>
			createEditor({
				plugins: [...createCorePlugins(), approximateTextMeasurementPlugin(), commentingPlugin()],
				store: createTLStore({}),
			})
		).toThrow('Plugin "commenting" declares the record type "comment-thread"')
	})
})
