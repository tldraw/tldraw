import {
	Extension,
	Extensions,
	extensions,
	generateHTML,
	generateJSON,
	generateText,
	InputRule,
	JSONContent,
	type KeyboardShortcutCommand,
} from '@tiptap/core'
import { Code } from '@tiptap/extension-code'
import { Highlight } from '@tiptap/extension-highlight'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Typography } from '@tiptap/extension-typography'
import { Node, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Selection, TextSelection } from '@tiptap/pm/state'
import { StarterKit, type StarterKitOptions } from '@tiptap/starter-kit'
import {
	Editor,
	ExtractShapeByProps,
	getOwnProperty,
	RichTextFontVisitorState,
	T,
	TLFontFace,
	TLRichText,
	WeakCache,
	toRichText,
} from '@tldraw/editor'
import { DefaultFontFaces } from '../../shapes/shared/defaultFonts'
import { LiteralTypingExtension } from './literalTyping'
import { WrapSelectionExtension } from './wrapSelection'

/** @public */
export const KeyboardShiftEnterTweakExtension = Extension.create({
	name: 'keyboardShiftEnterHandler',
	addKeyboardShortcuts() {
		return {
			// We don't support soft breaks, so we just use the default enter command.
			'Shift-Enter': ({ editor }) => editor.commands.enter(),
		}
	},
})

/**
 * Cmd/Ctrl+Enter ticks the task item the cursor sits in, or every item the selection touches. They
 * all take the first item's new state, so one press reads as a single toggle rather than inverting
 * each item separately.
 *
 * Shapes bind Cmd+Enter too (finishing the edit, adding the next note), and their key handlers run
 * ahead of this keymap. RichTextArea doesn't pass the chord to them while the selection is in a task
 * item, so this works in any shape that edits rich text, custom shapes included.
 *
 * @public
 */
export const TaskItemToggleExtension = Extension.create({
	name: 'taskItemToggleHandler',
	addKeyboardShortcuts() {
		const toggle: KeyboardShortcutCommand = ({ editor }) =>
			editor.commands.command(({ tr, state, dispatch }) => {
				// Keyed by position so an item is only collected once. We look up from each
				// textblock rather than collecting every taskItem in the range: a cursor inside a
				// nested item is also "between" its parent item, which shouldn't tick as well.
				const items = new Map<number, ProseMirrorNode>()
				state.doc.nodesBetween(state.selection.from, state.selection.to, (node, pos) => {
					if (!node.isTextblock) return true
					const $pos = state.doc.resolve(pos)
					for (let depth = $pos.depth; depth > 0; depth--) {
						if ($pos.node(depth).type.name === 'taskItem') {
							items.set($pos.before(depth), $pos.node(depth))
							break
						}
					}
					return false
				})

				if (items.size === 0) return false
				if (!dispatch) return true

				const checked = !items.values().next().value!.attrs.checked
				for (const [pos, node] of items) {
					tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked })
				}
				return true
			})
		return {
			'Mod-Enter': toggle,
			// Off Apple platforms `Mod` is only Ctrl, but RichTextArea keeps Meta+Enter in a task item
			// from the shape too, so Meta+Enter would otherwise do nothing.
			'Meta-Enter': toggle,
		}
	},
})

/**
 * TipTap's TaskItem, with a start-of-line shortcut that also takes the markdown spellings: `[ ] `,
 * `[] ` and `[x] `, each optionally led by `-` as in `-[ ] ` or `- [x] `.
 *
 * `- ` makes a bullet list on its own before the brackets are typed, so `- [ ] ` arrives here inside
 * a list item. That item is lifted out of its list first; otherwise the task list would nest inside
 * the bullet, and the item would show both a bullet and a checkbox.
 */
const DefaultTaskItem = TaskItem.extend({
	addInputRules() {
		return [
			new InputRule({
				find: /^\s*-?\s?\[([ xX])?\]\s$/,
				handler: ({ state, range, match, chain }) => {
					const $from = state.doc.resolve(range.from)
					// Inside a task item already: TipTap's rule would nest a second checkbox here.
					for (let depth = $from.depth; depth > 0; depth--) {
						if ($from.node(depth).type.name === this.name) return
					}
					const checked = match[1]?.toLowerCase() === 'x'
					const isInListItem = $from.depth > 1 && $from.node(-1).type.name === 'listItem'
					if (!isInListItem) {
						chain()
							.deleteRange(range)
							.toggleTaskList()
							.updateAttributes(this.name, { checked })
							.run()
						return
					}
					// In a list item, swap the item for a task list where it stands, splitting its list
					// around it. Lifting it and then toggling only works one level deep: in a nested list
					// the lift lands it in the outer list, and the toggle then throws on that list.
					chain()
						.deleteRange(range)
						.command(({ tr }) => {
							const $pos = tr.selection.$from
							const listDepth = $pos.depth - 2
							const list = $pos.node(listDepth)
							const index = $pos.index(listDepth)
							const items: ProseMirrorNode[] = []
							list.forEach((item) => items.push(item))
							const taskList = tr.doc.type.schema.nodes.taskList.create(
								null,
								this.type.create({ checked }, items[index].content)
							)
							const before = items.slice(0, index)
							const after = items.slice(index + 1)
							const listBefore = before.length ? list.type.create(list.attrs, before) : undefined
							const listStart = $pos.before(listDepth)
							tr.replaceWith(listStart, $pos.after(listDepth), [
								...(listBefore ? [listBefore] : []),
								taskList,
								...(after.length ? [list.type.create(list.attrs, after)] : []),
							])
							// Put the cursor back at its offset in the item's text, now in the task item.
							const taskListStart = listStart + (listBefore?.nodeSize ?? 0)
							const textStart = Selection.near(tr.doc.resolve(taskListStart)).from
							tr.setSelection(TextSelection.create(tr.doc, textStart + $pos.parentOffset))
							return true
						})
						.run()
				},
			}),
		]
	},
})

// We change the default Code to override what's in the StarterKit.
// It allows for other attributes/extensions.
// @ts-ignore this is fine.
Code.config.excludes = undefined

// We want the highlighting to take precedence over bolding/italics/links
// as far as rendering is concerned. Otherwise, the highlighting
// looks broken up.
Highlight.config.priority = 1100

/**
 * Build tldraw's default TipTap extension set, optionally overriding the bundled `StarterKit`
 * options. The one lever most consumers want is turning individual nodes off (e.g. comments use a
 * headingless set via `getTipTapDefaultExtensions({ heading: false })`); because `StarterKit` is a
 * single umbrella extension, its sub-extensions can only be disabled through its config, not by
 * filtering the returned array. Extensions outside the kit — `TaskList` and `TaskItem` among them —
 * can be filtered out of the result by name.
 *
 * @public
 */
export function getTipTapDefaultExtensions(
	starterKitOptions?: Partial<StarterKitOptions>
): Extensions {
	return [
		StarterKit.configure({
			blockquote: false,
			codeBlock: false,
			horizontalRule: false,
			link: {
				openOnClick: false,
				autolink: true,
				// TipTap strips hrefs outside its own protocol list, which would drop app links
				// (`vscode://…`) that shape links accept.
				isAllowedUri: (url, { defaultValidate }) => defaultValidate(url) || T.linkUrl.isValid(url),
			},
			// List every enabled block type: a missing one gets an empty paragraph appended after it
			// that the user can't delete (#7641 for lists, #11113 for headings).
			trailingNode: {
				notAfter: [
					'paragraph',
					'heading',
					'bulletList',
					'orderedList',
					'listItem',
					'taskList',
					'taskItem',
				],
			},
			...starterKitOptions,
		}),
		Highlight,
		TaskList,
		DefaultTaskItem.configure({ nested: true }),
		TaskItemToggleExtension,
		Typography,
		LiteralTypingExtension,
		WrapSelectionExtension,
		KeyboardShiftEnterTweakExtension,

		// N.B. We disable the text direction core extension in RichTextArea,
		// but we add it back in again here in our own extensions list so that
		// people can omit/override it if they want to.
		extensions.TextDirection.configure({ direction: 'auto' }),
	]
}

/**
 * Default extensions for the TipTap editor.
 *
 * @public
 */
export const tipTapDefaultExtensions: Extensions = getTipTapDefaultExtensions()

// todo: bust this if the editor changes, too
const htmlCache = new WeakCache<TLRichText, string>()

/**
 * Renders HTML from a rich text string using an explicit set of TipTap extensions, rather than the
 * ones configured on an editor. Use this when rendering rich text outside of a shape's editor
 * config (e.g. comments, which render through their own headingless extension set).
 *
 * @param richText - The rich text content.
 * @param extensions - The TipTap extensions to render with.
 *
 * @public
 */
export function renderHtmlFromRichTextWithExtensions(
	richText: TLRichText,
	extensions: Extensions
): string {
	const html = generateHTML(richText as JSONContent, extensions)
	// We replace empty paragraphs and headings with a single line break to prevent the browser from
	// collapsing them, which would make the shape's bounds shorter than the editor draws its text.
	// The block's attributes are kept: blocks render with a `dir` attribute, usually `auto` but `ltr`
	// or `rtl` when the direction was set explicitly or parsed from pasted HTML.
	return html.replace(/<(p|h[1-6])([^>]*)><\/\1>/g, '<$1$2><br /></$1>')
}

/**
 * Renders HTML from a rich text string.
 *
 * @param editor - The editor instance.
 * @param richText - The rich text content.
 *
 * @public
 */
export function renderHtmlFromRichText(editor: Editor, richText: TLRichText) {
	return htmlCache.get(richText, () => {
		const tipTapExtensions =
			editor.getTextOptions().tipTapConfig?.extensions ?? tipTapDefaultExtensions
		return renderHtmlFromRichTextWithExtensions(richText, tipTapExtensions)
	})
}

/**
 * Renders HTML from a rich text string for measurement.
 * @param editor - The editor instance.
 * @param richText - The rich text content.
 *
 * @public
 */
export function renderHtmlFromRichTextForMeasurement(editor: Editor, richText: TLRichText) {
	const html = renderHtmlFromRichText(editor, richText)
	return `<div class="tl-rich-text">${html}</div>`
}

// A weak cache used to store plaintext that's been extracted from rich text.
const plainTextFromRichTextCache = new WeakCache<TLRichText, string>()

export function isEmptyRichText(richText: TLRichText) {
	// An empty document has no text. It can be encoded several equally-valid ways:
	// an empty `content` array at the doc level, or a single paragraph whose own
	// `content` is missing or an empty array. The interactive editor emits the
	// single-paragraph / missing-`content` form; programmatic authoring (snapshot
	// loads, and agents/importers emitting tldraw JSON) commonly emits the
	// empty-array forms. Treat them all as empty.
	if (richText.content.length === 0) return true
	if (richText.content.length === 1) {
		const node = richText.content[0] as any
		if (!node.content || node.content.length === 0) return true
	}
	return false
}

export function trimShapeRichText(
	editor: Editor,
	shape: ExtractShapeByProps<{ richText: TLRichText }>
) {
	const richText = trimRichText(shape.props.richText)
	if (richText !== shape.props.richText) {
		editor.updateShape({ id: shape.id, type: shape.type, props: { richText } })
	}
}

export function trimRichText(richText: TLRichText): TLRichText {
	if (isEmptyRichText(richText)) return richText

	function trimEdge(
		node: JSONContent,
		edge: 'start' | 'end',
		parentType?: string
	): JSONContent | null {
		if (node.type === 'hardBreak') return null
		if (node.type === 'text' && node.text !== undefined) {
			const text = edge === 'start' ? node.text.trimStart() : node.text.trimEnd()
			if (!text) return null
			return text === node.text ? node : { ...node, text }
		}

		const content = node.content ?? []
		for (let i = 0; i < content.length; i++) {
			const index = edge === 'start' ? i : content.length - 1 - i
			const child = content[index]
			const trimmed = trimEdge(child, edge, node.type)
			if (!trimmed) continue
			if (i === 0 && trimmed === child) return node
			return {
				...node,
				content:
					edge === 'start'
						? [trimmed, ...content.slice(index + 1)]
						: [...content.slice(0, index), trimmed],
			}
		}

		// A list item needs its first paragraph, even when that paragraph is empty.
		if (
			node.type === 'doc' ||
			(parentType === 'doc' && (node.type === 'paragraph' || node.type === 'heading'))
		) {
			return null
		}
		return content.length ? { ...node, content: [] } : node
	}

	const start = trimEdge(richText as JSONContent, 'start')
	const trimmed = start && trimEdge(start, 'end')
	return trimmed ? (trimmed as TLRichText) : toRichText('')
}

/**
 * Whether the editor's active rich text selection is inside a list. When it is, our Tab handler
 * bows out so TipTap's own Tab bindings can nest and un-nest the item instead of inserting a tab
 * character into the line.
 *
 * @internal
 */
export function isEditingRichTextList(editor: Editor) {
	const textEditor = editor.getRichTextEditor()
	return !!(
		textEditor?.isActive('bulletList') ||
		textEditor?.isActive('orderedList') ||
		textEditor?.isActive('taskList')
	)
}

/**
 * Whether the editor's active rich text selection is inside a task item. RichTextArea checks this
 * to keep Cmd+Enter from the shape's key handler, so {@link TaskItemToggleExtension} can tick the
 * item instead.
 *
 * The extension has to actually be installed for that to be true. Filtering it out of the set while
 * keeping task lists is a reasonable thing to want — it's how you get Cmd+Enter back to finishing
 * the edit — and withholding the chord for a keymap that isn't there would leave it doing nothing.
 *
 * @internal
 */
export function isEditingRichTextTaskItem(editor: Editor) {
	const textEditor = editor.getRichTextEditor()
	if (!textEditor?.isActive('taskItem')) return false
	return textEditor.extensionManager.extensions.some(
		(extension) => extension.name === TaskItemToggleExtension.name
	)
}

/**
 * Flips the `index`th task item, counting in document order, which is also the order the rendered
 * checkboxes appear in the DOM. Returns the rich text unchanged if there's no such item.
 *
 * @internal
 */
export function toggleTaskItemInRichText(richText: TLRichText, index: number): TLRichText {
	let seen = 0
	const visit = (node: JSONContent): JSONContent => {
		if (node.type === 'taskItem' && seen++ === index) {
			node = { ...node, attrs: { ...node.attrs, checked: !node.attrs?.checked } }
		}
		return node.content ? { ...node, content: node.content.map(visit) } : node
	}
	return visit(richText as JSONContent) as TLRichText
}

const hasTaskListCache = new WeakCache<TLRichText, boolean>()

/** @internal */
export function richTextHasTaskList(richText: TLRichText) {
	return hasTaskListCache.get(richText, () => {
		const visit = (node: JSONContent): boolean =>
			node.type === 'taskList' || !!node.content?.some(visit)
		return visit(richText as JSONContent)
	})
}

/**
 * Renders plaintext from a rich text string.
 * @param editor - The editor instance.
 * @param richText - The rich text content.
 *
 * @public
 */
export function renderPlaintextFromRichText(editor: Editor, richText: TLRichText) {
	if (isEmptyRichText(richText)) return ''

	return plainTextFromRichTextCache.get(richText, () => {
		const tipTapExtensions =
			editor.getTextOptions().tipTapConfig?.extensions ?? tipTapDefaultExtensions
		return generateText(richText as JSONContent, tipTapExtensions, {
			blockSeparator: '\n',
		})
	})
}

/**
 * Renders JSONContent from html.
 * @param editor - The editor instance.
 * @param richText - The rich text content.
 *
 * @public
 */
export function renderRichTextFromHTML(editor: Editor, html: string): TLRichText {
	const tipTapExtensions =
		editor.getTextOptions().tipTapConfig?.extensions ?? tipTapDefaultExtensions
	return generateJSON(html, tipTapExtensions) as TLRichText
}

/** @public */
export function defaultAddFontsFromNode(
	node: Node,
	state: RichTextFontVisitorState,
	addFont: (font: TLFontFace) => void
) {
	// Headings render bold through the browser's default h1–h6 styles, not a mark. Without the
	// bold face here, a heading is measured with synthetic bold and wraps once the real (wider)
	// bold face loads, with nothing to re-measure it (#11105).
	if (node.type.name === 'heading' && state.weight !== 'bold') {
		state = { ...state, weight: 'bold' }
	}

	for (const mark of node.marks) {
		if (mark.type.name === 'bold' && state.weight !== 'bold') {
			state = { ...state, weight: 'bold' }
		}
		if (mark.type.name === 'italic' && state.style !== 'italic') {
			state = { ...state, style: 'italic' }
		}
		if (mark.type.name === 'code' && state.family !== 'tldraw_mono') {
			state = { ...state, family: 'tldraw_mono' }
		}
	}

	const fontsForFamily = getOwnProperty(DefaultFontFaces, state.family)
	if (!fontsForFamily) return state

	const fontsForStyle = getOwnProperty(fontsForFamily, state.style)
	if (!fontsForStyle) return state

	const fontsForWeight = getOwnProperty(fontsForStyle, state.weight)
	if (!fontsForWeight) return state

	addFont(fontsForWeight)

	return state
}
