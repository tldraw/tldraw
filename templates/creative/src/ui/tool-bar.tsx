import { ComponentType } from 'react'
import { Editor, GeoShapeGeoStyle, useEditor, useValue } from 'tldraw'
import { PEOPLE, currentUserId } from '../people'
import { CommentIcon, FrameIcon, HandIcon, RectangleIcon, SelectIcon, TextIcon } from './icons'

interface Tool {
	id: string
	label: string
	shortcut: string
	Icon: ComponentType
	/** Clients review; they don't draw. */
	teamOnly?: boolean
}

const TOOLS: Tool[] = [
	{ id: 'select', label: 'Select', shortcut: 'V', Icon: SelectIcon },
	{ id: 'hand', label: 'Pan', shortcut: 'H', Icon: HandIcon },
	{ id: 'frame', label: 'Frame', shortcut: 'F', Icon: FrameIcon, teamOnly: true },
	{ id: 'text', label: 'Text', shortcut: 'T', Icon: TextIcon, teamOnly: true },
	{ id: 'rectangle', label: 'Shape', shortcut: 'R', Icon: RectangleIcon, teamOnly: true },
	{ id: 'comment', label: 'Comment', shortcut: 'C', Icon: CommentIcon },
]

function selectTool(editor: Editor, id: string) {
	if (id === 'rectangle') {
		editor.setStyleForNextShapes(GeoShapeGeoStyle, 'rectangle')
		editor.setCurrentTool('geo')
		return
	}
	editor.setCurrentTool(id)
}

export function ToolBar() {
	const editor = useEditor()
	const current = useValue(
		'current tool',
		() => {
			const id = editor.getCurrentToolId()
			return id === 'geo' ? 'rectangle' : id
		},
		[editor]
	)
	const userId = useValue('user', () => currentUserId.get(), [])
	const isClient = PEOPLE[userId]?.role === 'client'

	return (
		<div className="tool-bar" role="toolbar" aria-label="Tools">
			{TOOLS.filter((tool) => !(isClient && tool.teamOnly)).map(({ id, label, shortcut, Icon }) => (
				<button
					key={id}
					className="tool-bar__tool"
					aria-pressed={current === id}
					aria-label={label}
					title={`${label} (${shortcut})`}
					onClick={() => selectTool(editor, id)}
				>
					<Icon />
				</button>
			))}
		</div>
	)
}
