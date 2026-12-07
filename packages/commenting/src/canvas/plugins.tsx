import {
	canvasLayerSlot,
	commandSlot,
	commandsCapability,
	commentSchemaRecords,
	defineCapability,
	definePlugin,
	keybindingSlot,
	type TLPlugin,
	uiToolItemsSlot,
	useEditor,
	useValue,
} from 'tldraw'
import { registerCommentAnchorLifecycle } from './anchor-lifecycle'
import { CommentTool, startCommentAt } from './comment-tool'
import { CanvasComments } from './comments-overlay'
import { type CommentingContext } from './context'
import { type CommentingOptions, getCanComment } from './options'
import { toggleCommentsHidden, toggleCommentsSidebar } from './state'

/**
 * What the app tells commenting: who the viewer is, how author ids become names, and the other
 * host wiring in {@link CommentingContext}. An app provides it with a plugin of its own, because
 * only the app knows who is signed in.
 *
 * @example
 * ```ts
 * const commentingHostPlugin = definePlugin({
 *   id: 'myCommentingHost',
 *   provides: { host: commentingHostCapability },
 *   setup() {
 *     return {
 *       host: { getContext: () => ({ currentUserId: session.userId.get(), resolveAuthor }) },
 *     }
 *   },
 * })
 * ```
 *
 * @public
 */
export interface TLCommentingHost {
	/** The host wiring. Reactive: read signals here, and commenting updates when they change. */
	getContext(): CommentingContext
}

/** @public */
export const commentingHostCapability = defineCapability<TLCommentingHost>('commentingHost')

/**
 * The model half of commenting. It adds the comment record types to the store schema, the comment
 * tool with its options, and the commands `comment`, `toggle-comments` and
 * `toggle-comments-sidebar`, with `c` bound to `comment`. It also keeps shape-anchored threads on
 * their shapes, whether or not any comments UI is mounted.
 *
 * Use it alone for an editor with no comments UI, such as an agent on a server. Pair it with
 * {@link commentingViewPlugin} for the default UI, or use {@link createCommentingPlugins}.
 *
 * @public
 */
export function commentingPlugin(options: Partial<CommentingOptions> = {}): TLPlugin {
	return definePlugin({
		id: 'commenting',
		records: commentSchemaRecords,
		tools: [CommentTool.configure(options)],
		optional: { host: commentingHostCapability },
		setup(ctx, { host }) {
			const { editor } = ctx
			ctx.onDispose(registerCommentAnchorLifecycle(editor))

			ctx.contribute(commandSlot, {
				id: 'comment',
				label: 'tool.comment',
				// Commenting is not editing: a viewer of a readonly file may comment on it.
				readonlyOk: true,
				can: () => getCanComment(editor, host?.getContext().currentUserId ?? null),
				run: () => void editor.setCurrentTool('comment'),
			})
			ctx.contribute(commandSlot, {
				id: 'toggle-comments',
				label: 'action.toggle-comments',
				readonlyOk: true,
				run: () => toggleCommentsHidden(editor),
			})
			ctx.contribute(commandSlot, {
				id: 'toggle-comments-sidebar',
				label: 'action.toggle-comments-sidebar',
				readonlyOk: true,
				run: () => toggleCommentsSidebar(editor),
			})
			ctx.contribute(keybindingSlot, { keys: 'c', command: 'comment' })
		},
	})
}

/** @react */
function CommentsLayer() {
	const editor = useEditor()
	const host = editor.plugins.get(commentingHostCapability)
	const context = useValue('commenting context', () => host.getContext(), [host])
	return <CanvasComments {...context} />
}

/**
 * The default comments UI: pins, thread popovers and the composer in a layer in front of the
 * canvas, and the comment tool item, which the toolbar's quick actions and the context menu show.
 * It requires {@link commentingHostCapability} from the app. The sidebar is not included: render
 * `CanvasCommentsSidebar` where your layout has room for it.
 *
 * @public
 */
export const commentingViewPlugin = definePlugin({
	id: 'commentingView',
	requires: { host: commentingHostCapability, commands: commandsCapability },
	setup(ctx, { commands }) {
		ctx.contribute(canvasLayerSlot, { id: 'comments', component: CommentsLayer })

		ctx.contribute(uiToolItemsSlot, ({ editor }) => [
			{
				id: 'comment',
				icon: 'comment',
				label: 'tool.comment',
				kbd: 'c',
				readonlyOk: true,
				onSelect(source) {
					// The menu opened at the last pointer down; the pointer is over the menu now.
					if (source === 'context-menu') {
						startCommentAt(editor, editor.inputs.getOriginPagePoint())
					} else {
						commands.run('comment', source)
					}
				},
			},
		])
	},
})

/**
 * All of commenting: {@link commentingPlugin} with these options, and {@link commentingViewPlugin}.
 * Add a plugin that provides {@link commentingHostCapability} too.
 *
 * @example
 * ```tsx
 * const plugins = [
 *   ...createTldrawPlugins(),
 *   ...createCommentingPlugins({ enableRegions: true }),
 *   myCommentingHostPlugin,
 * ]
 * <Tldraw plugins={plugins} />
 * ```
 *
 * @public
 */
export function createCommentingPlugins(options: Partial<CommentingOptions> = {}): TLPlugin[] {
	return [commentingPlugin(options), commentingViewPlugin]
}
