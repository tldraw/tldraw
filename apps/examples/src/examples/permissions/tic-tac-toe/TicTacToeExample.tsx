import { useState } from 'react'
import {
	createTLSchemaFromUtils,
	DefaultToolbar,
	defaultShapeUtils,
	Editor,
	TLComponents,
	TLCreateShapePartial,
	TLDOCUMENT_ID,
	TLDocument,
	Tldraw,
	TldrawUiButton,
	TldrawUiMenuItem,
	TldrawUiMenuToolItem,
	TLOnBeforeCommit,
	TLRecord,
	TLRecordReader,
	TLUiOverrides,
	useEditor,
	useIsToolSelected,
	useTools,
	useValue,
} from 'tldraw'
import 'tldraw/tldraw.css'
import {
	DemoUser,
	RejectionToasts,
	UserColumn,
	useLocalSync,
} from '../../../permissions-fixtures/demo'
import {
	changesOf,
	editorReader,
	getGameState,
	serverShape,
	serverWrite,
} from '../../../permissions-fixtures/games'
import { LocalRoom } from '../../../permissions-fixtures/local-room'
import {
	BoardLineShapeUtil,
	CELL_SIZE,
	cellShapeId,
	getShapeCell,
	Mark,
	OCircleShapeUtil,
	OPlaceTool,
	PIECE_TYPE,
	XBoxShapeUtil,
	XPlaceTool,
} from './shapes'

const PLAYERS: (DemoUser & { mark: Mark })[] = [
	{ id: 'player-x', name: 'Player X', color: '#cc2200', mark: 'x' },
	{ id: 'player-o', name: 'Player O', color: '#0055cc', mark: 'o' },
]

function markOf(userId: string | null): Mark | null {
	return PLAYERS.find((p) => p.id === userId)?.mark ?? null
}

interface GameState {
	turn: Mark
}

const CUSTOM_SHAPE_UTILS = [XBoxShapeUtil, OCircleShapeUtil, BoardLineShapeUtil]
const schema = createTLSchemaFromUtils({
	shapeUtils: [...defaultShapeUtils, ...CUSTOM_SHAPE_UTILS],
})

const WIN_LINES = [
	[0, 1, 2],
	[3, 4, 5],
	[6, 7, 8],
	[0, 3, 6],
	[1, 4, 7],
	[2, 5, 8],
	[0, 4, 8],
	[2, 4, 6],
]

// [1]
function getWinner(records: TLRecordReader<TLRecord>): Mark | 'draw' | null {
	const grid: (Mark | null)[] = []
	for (let row = 0; row < 3; row++) {
		for (let col = 0; col < 3; col++) {
			const piece = records.get(cellShapeId(col, row))
			grid.push(piece?.typeName !== 'shape' ? null : piece.type === PIECE_TYPE.x ? 'x' : 'o')
		}
	}
	for (const [a, b, c] of WIN_LINES) {
		if (grid[a] && grid[a] === grid[b] && grid[a] === grid[c]) return grid[a]
	}
	return grid.every(Boolean) ? 'draw' : null
}

// [2]
function checkPlacement(
	mark: Mark | null,
	piece: TLCreateShapePartial,
	before: TLRecordReader<TLRecord>
) {
	if (!mark) return { reason: 'Only players can place pieces' }
	if (piece.type !== PIECE_TYPE[mark]) return { reason: `You play ${mark.toUpperCase()}` }
	if (getWinner(before)) return { reason: 'The game is over' }
	if (getGameState<GameState>(before).turn !== mark) return { reason: 'Not your turn' }
	if (piece.id === undefined) return true
	const cell = getShapeCell({ x: piece.x ?? 0, y: piece.y ?? 0 })
	if (!cell || piece.id !== cellShapeId(cell.col, cell.row)) {
		return { reason: 'Pieces go in a cell' }
	}
	if (before.get(piece.id)) return { reason: 'That cell is taken' }
	return true
}

// [3]
const onBeforeCommit: TLOnBeforeCommit = ({ diff, userId, before, after }) => {
	const mark = markOf(userId)
	let placed = 0
	for (const { op, from, to } of changesOf(diff)) {
		const record = (to ?? from)!
		if (record.typeName === 'shape') {
			if (record.type === 'ttt-board-line') return { reason: 'The board is fixed' }
			if (op !== 'added') return { reason: 'Pieces stay where they are placed' }
			const rejection = checkPlacement(mark, record, before)
			if (rejection !== true) return rejection
			placed++
		}
	}
	const turnBefore = getGameState<GameState>(before).turn
	const turnAfter = getGameState<GameState>(after).turn
	if (placed > 1) return { reason: 'One piece per turn' }
	if (placed === 1 && turnAfter === turnBefore) return { reason: 'Placing a piece ends your turn' }
	if (placed === 0 && diff.updated[TLDOCUMENT_ID]) {
		return { reason: 'Only a placement can change the turn' }
	}
	return true
}

const room = new LocalRoom({ onBeforeCommit, schema })

// [4]
function newGame() {
	const halfThick = 3
	const boardSize = CELL_SIZE * 3
	serverWrite(room, (store) => {
		for (const record of store.getAll()) {
			if (record.typeName === 'shape') store.delete(record)
		}
		const lines = [
			{ x: CELL_SIZE - halfThick, y: 0, w: 6, h: boardSize },
			{ x: CELL_SIZE * 2 - halfThick, y: 0, w: 6, h: boardSize },
			{ x: 0, y: CELL_SIZE - halfThick, w: boardSize, h: 6 },
			{ x: 0, y: CELL_SIZE * 2 - halfThick, w: boardSize, h: 6 },
		]
		lines.forEach(({ x, y, w, h }, i) => {
			store.put(
				serverShape(
					{
						id: `shape:board-${i}` as any,
						type: 'ttt-board-line',
						x,
						y,
						props: { w, h },
						isLocked: true,
					},
					`a${i + 1}` as any
				)
			)
		})
		const doc = store.get(TLDOCUMENT_ID) as TLDocument
		store.put({ ...doc, meta: { ...doc.meta, turn: 'x' } satisfies GameState })
	})
}
newGame()

// [5]
function registerChecks(editor: Editor, mark: Mark) {
	const reader = editorReader(editor)

	editor.registerPermissionHandler('create-shapes', (data) => {
		// Paste and file drop ask with no data: they could hold anything
		if (!data) return false
		for (const piece of data.shapes) {
			const rejection = checkPlacement(mark, piece, reader)
			if (rejection !== true) return rejection
		}
		return true
	})
	editor.registerPermissionHandler('edit-shapes', () => ({
		reason: 'Pieces stay where they are placed',
	}))
	editor.registerPermissionHandler('delete-shapes', () => ({ reason: 'No take-backs' }))
}

function makeOverrides(mark: Mark): TLUiOverrides {
	return {
		tools(editor, tools) {
			tools[`${mark}-place`] = {
				id: `${mark}-place`,
				icon: mark === 'x' ? 'cross-2' : 'geo-ellipse',
				label: `Place ${mark.toUpperCase()}`,
				kbd: mark,
				// [6]
				isEnabled: (editor) =>
					editor.can('create-shapes', { shapes: [{ type: PIECE_TYPE[mark] }] }),
				onSelect: () => editor.setCurrentTool(`${mark}-place`),
			}
			return tools
		},
	}
}

function makeComponents(mark: Mark): TLComponents {
	return {
		Toolbar: (props) => {
			const tools = useTools()
			const tool = tools[`${mark}-place`]
			const isPlaceSelected = useIsToolSelected(tool)
			const isSelectSelected = useIsToolSelected(tools['select'])
			const isHandSelected = useIsToolSelected(tools['hand'])
			return (
				<DefaultToolbar {...props}>
					<TldrawUiMenuItem {...tools['select']} isSelected={isSelectSelected} />
					<TldrawUiMenuItem {...tools['hand']} isSelected={isHandSelected} />
					{/* Only TldrawUiMenuToolItem reads `isEnabled`; a plain menu item would ignore it */}
					<TldrawUiMenuToolItem toolId={`${mark}-place`} isSelected={isPlaceSelected} />
				</DefaultToolbar>
			)
		},
		TopPanel: () => (
			<>
				<RejectionToasts />
				<GameStatus mark={mark} />
			</>
		),
		StylePanel: null,
	}
}

function GameStatus({ mark }: { mark: Mark }) {
	const editor = useEditor()
	const reader = editorReader(editor)
	const status = useValue(
		'status',
		() => {
			const winner = getWinner(reader)
			if (winner === 'draw') return "It's a draw"
			if (winner) return winner === mark ? 'You win' : 'You lose'
			return getGameState<GameState>(reader).turn === mark ? 'Your turn' : "Opponent's turn"
		},
		[editor, mark]
	)
	return <div className="permissions-panel tlui-menu">{status}</div>
}

const PLAYER_UI = Object.fromEntries(
	PLAYERS.map((p) => [
		p.id,
		{
			tools: [p.mark === 'x' ? XPlaceTool : OPlaceTool],
			overrides: makeOverrides(p.mark),
			components: makeComponents(p.mark),
		},
	])
)

function PlayerEditor({ player }: { player: (typeof PLAYERS)[number] }) {
	const [editor, setEditor] = useState<Editor | null>(null)
	const store = useLocalSync({ room, user: player, onBeforeCommit, schema })
	const ui = PLAYER_UI[player.id]
	return (
		<UserColumn
			user={player}
			editor={editor}
			controls={
				<TldrawUiButton type="normal" onClick={newGame}>
					New game
				</TldrawUiButton>
			}
		>
			<Tldraw
				store={store}
				autoFocus={false}
				shapeUtils={CUSTOM_SHAPE_UTILS}
				tools={ui.tools}
				overrides={ui.overrides}
				components={ui.components}
				options={{ maxPages: 1 }}
				onMount={(editor) => {
					setEditor(editor)
					registerChecks(editor, player.mark)
					editor.setCurrentTool(`${player.mark}-place`)
					editor.zoomToBounds(
						{ x: -50, y: -50, w: CELL_SIZE * 3 + 100, h: CELL_SIZE * 3 + 100 },
						{ animation: { duration: 0 } }
					)
				}}
			/>
		</UserColumn>
	)
}

export default function TicTacToeExample() {
	return (
		<div className="permissions-columns">
			{PLAYERS.map((player) => (
				<PlayerEditor key={player.id} player={player} />
			))}
		</div>
	)
}

/*
[1]
The diff check can only read records by id: `before.get(id)`. It cannot ask "which pieces are on
the board". Giving each cell a fixed shape id turns that question into nine lookups, so the room
can work out a winner and refuse moves after the game ends.

[2]
One rule for one placement. The room calls it with `before`, the editor calls it with a reader
over its own store. The editor's store is reactive, so the toolbar button and the status follow
the turn by themselves.

[3]
The room's diff check, also run by each editor. Whose turn it is lives in the document record's
meta, because the room can't see React state. A placement must add one piece of your mark, in a
free cell, on your turn, and must hand the turn over in the same operation. The board lines are
locked, and the check also rejects any change to them, so unlocking them doesn't help.

[4]
The server writes the board straight into the room's storage. These writes skip `onBeforeCommit`, which
only judges what clients push. That is why neither player can create the board, but the game
still has one.

[5]
The permission handlers ask the same rule. `edit-shapes` and `delete-shapes` are always rejected,
so placed pieces have no handles and delete is disabled. Selection still works: v1 never limits
selection.

[6]
Custom tools say whether they can be used with `isEnabled`. The tool's own `onPointerDown` asks
`create-shapes` again with the exact piece, which also catches a taken cell.
*/
