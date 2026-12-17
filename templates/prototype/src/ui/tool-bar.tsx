import { ComponentType } from 'react'
import { useEditor, useValue } from 'tldraw'
import {
	ArrowIcon,
	CommentIcon,
	FrameIcon,
	HandIcon,
	NoteIcon,
	SelectIcon,
	TextIcon,
} from './icons'

const TOOLS: { id: string; label: string; shortcut: string; Icon: ComponentType }[] = [
	{ id: 'select', label: 'Move', shortcut: 'V', Icon: SelectIcon },
	{ id: 'hand', label: 'Hand', shortcut: 'H', Icon: HandIcon },
	{ id: 'frame', label: 'Frame', shortcut: 'F', Icon: FrameIcon },
	{ id: 'text', label: 'Text', shortcut: 'T', Icon: TextIcon },
	{ id: 'arrow', label: 'Arrow', shortcut: 'A', Icon: ArrowIcon },
	{ id: 'note', label: 'Sticky note', shortcut: 'N', Icon: NoteIcon },
	{ id: 'comment', label: 'Comment', shortcut: 'C', Icon: CommentIcon },
]

/** The kit's own toolbar, limited to the tools a prototyping board needs. */
export function ToolBar() {
	const editor = useEditor()
	const current = useValue('current tool', () => editor.getCurrentToolId(), [editor])

	return (
		<div className="tool-bar" role="toolbar" aria-label="Tools">
			{TOOLS.map(({ id, label, shortcut, Icon }, i) => (
				<button
					key={id}
					className="tool-bar__tool"
					data-divider={i === 2 || i === 6 || undefined}
					aria-pressed={current === id}
					aria-label={label}
					title={`${label} (${shortcut})`}
					onClick={() => editor.setCurrentTool(id)}
				>
					<Icon />
				</button>
			))}
		</div>
	)
}
