import { useState } from 'react'
import {
	createShapeId,
	createTLSchemaFromUtils,
	DefaultToolbar,
	defaultShapeUtils,
	Editor,
	getIndices,
	TLComponents,
	TLDOCUMENT_ID,
	TLDocument,
	Tldraw,
	TldrawUiButton,
	TldrawUiMenuItem,
	TLOnBeforeCommit,
	TLRecord,
	TLShape,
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
import { BOARD_SIZE, ChkBoardShapeUtil, ChkPieceShapeUtil, pieceCorner } from './shapes'

type Side = 'red' | 'blue'

const PLAYERS: (DemoUser & { side: Side })[] = [
	{ id: 'player-red', name: 'Player Red', color: '#cc2200', side: 'red' },
	{ id: 'player-blue', name: 'Player Blue', color: '#0055cc', side: 'blue' },
]

function sideOf(userId: string | null): Side | null {
	return PLAYERS.find((p) => p.id === userId)?.side ?? null
}

function other(side: Side): Side {
	return side === 'red' ? 'blue' : 'red'
}

interface GameState {
	turn: Side
}

// [1]
declare module 'tldraw' {
	interface TLPermissions {
		'end-turn': null
	}
}

const CUSTOM_SHAPE_UTILS = [ChkBoardShapeUtil, ChkPieceShapeUtil]
const schema = createTLSchemaFromUtils({
	shapeUtils: [...defaultShapeUtils, ...CUSTOM_SHAPE_UTILS],
})

function pieceSide(shape: TLRecord): Side | null {
	return shape.typeName === 'shape' && shape.type === 'chk-piece'
		? (shape.props as { fill: Side }).fill
		: null
}

// [2]
const rules = {
	move(side: Side | null, turn: Side | undefined, piece: TLShape) {
		if (!side) return { reason: 'Only players can move pieces' }
		if (turn !== side) return { reason: 'Not your turn' }
		if (pieceSide(piece) !== side) return { reason: 'That is not your piece' }
		return true
	},
	capture(side: Side | null, turn: Side | undefined, piece: TLShape) {
		if (!side) return { reason: 'Only players can capture' }
		if (turn !== side) return { reason: 'Not your turn' }
		if (pieceSide(piece) !== other(side)) return { reason: 'You can only capture the other side' }
		return true
	},
	endTurn(side: Side | null, turn: Side | undefined) {
		if (!side || turn !== side) return { reason: 'Not your turn' }
		return true
	},
}

// [3]
const onBeforeCommit: TLOnBeforeCommit = ({ diff, userId, before, after }) => {
	const side = sideOf(userId)
	const turn = getGameState<GameState>(before).turn
	for (const { op, from, to } of changesOf(diff)) {
		const record = (to ?? from)!
		if (record.typeName === 'document') {
			const rejection = rules.endTurn(side, turn)
			if (rejection !== true) return rejection
			if (getGameState<GameState>(after).turn !== other(side!)) {
				return { reason: 'The turn passes to the other side' }
			}
			continue
		}
		if (record.typeName !== 'shape') continue
		if (record.type === 'chk-board') return { reason: 'The board is fixed' }
		if (op === 'added') return { reason: 'Pieces come from the server' }
		if (op === 'removed') {
			const rejection = rules.capture(side, turn, from as TLShape)
			if (rejection !== true) return rejection
			continue
		}
		const rejection = rules.move(side, turn, from as TLShape)
		if (rejection !== true) return rejection
		// Granular: a move and a king label are fine, a rotation or a color swap is not
		if ((to as TLShape).rotation !== (from as TLShape).rotation)
			return { reason: 'Pieces do not rotate' }
		if (pieceSide(to!) !== pieceSide(from!)) return { reason: 'Pieces keep their color' }
	}
	return true
}

const room = new LocalRoom({ onBeforeCommit, schema })

// [4]
function newGame() {
	serverWrite(room, (store) => {
		for (const record of store.getAll()) {
			if (record.typeName === 'shape') store.delete(record)
		}
		const indices = getIndices(32)
		store.put(
			serverShape(
				{ id: createShapeId('board'), type: 'chk-board', x: 0, y: 0, props: {}, isLocked: true },
				indices[0]
			)
		)
		let i = 1
		for (let row = 0; row < 8; row++) {
			if (row > 2 && row < 5) continue
			for (let col = 0; col < 8; col++) {
				if ((col + row) % 2 !== 1) continue
				store.put(
					serverShape(
						{
							id: createShapeId(`piece-${col}-${row}`),
							type: 'chk-piece',
							...pieceCorner(col, row),
							props: { fill: row < 3 ? 'red' : 'blue', label: '' },
						},
						indices[i++]
					)
				)
			}
		}
		const doc = store.get(TLDOCUMENT_ID) as TLDocument
		store.put({ ...doc, meta: { ...doc.meta, turn: 'red' } satisfies GameState })
	})
}
newGame()

// [5]
function registerChecks(editor: Editor, side: Side) {
	const turn = () => getGameState<GameState>(editorReader(editor)).turn
	const selection = (data?: { shapes: TLShape[] }) => data?.shapes ?? editor.getSelectedShapes()

	editor.registerPermissionHandler('create-shapes', () => false)
	editor.registerPermissionHandler('edit-shapes', (data) => {
		for (const piece of selection(data)) {
			const rejection = rules.move(side, turn(), piece)
			if (rejection !== true) return rejection
		}
		return true
	})
	editor.registerPermissionHandler('delete-shapes', (data) => {
		for (const piece of selection(data)) {
			const rejection = rules.capture(side, turn(), piece)
			if (rejection !== true) return rejection
		}
		return true
	})
	editor.registerPermissionHandler('end-turn', () => rules.endTurn(side, turn()))
}

function endTurn(editor: Editor, side: Side) {
	const doc = editor.getDocumentSettings()
	editor.updateDocumentSettings({ meta: { ...doc.meta, turn: other(side) } })
}

const components: TLComponents = {
	Toolbar: (props) => {
		const tools = useTools()
		const isSelectSelected = useIsToolSelected(tools['select'])
		const isHandSelected = useIsToolSelected(tools['hand'])
		return (
			<DefaultToolbar {...props}>
				<TldrawUiMenuItem {...tools['select']} isSelected={isSelectSelected} />
				<TldrawUiMenuItem {...tools['hand']} isSelected={isHandSelected} />
			</DefaultToolbar>
		)
	},
	TopPanel: RejectionToasts,
	StylePanel: null,
}

function PlayerControls({ editor, side }: { editor: Editor; side: Side }) {
	const canEndTurn = useValue('can end turn', () => editor.can('end-turn'), [editor])
	// [6]
	const hint = useValue(
		'hint',
		() => {
			const turn = getGameState<GameState>(editorReader(editor)).turn
			if (turn !== side) return 'Waiting for the other side'
			const selected = editor.getSelectedShapes()
			if (selected.some((s) => pieceSide(s) === other(side))) {
				return 'Press delete to capture'
			}
			return 'Your turn: drag a piece, double-click to crown a piece'
		},
		[editor, side]
	)
	return (
		<>
			<TldrawUiButton type="normal" disabled={!canEndTurn} onClick={() => endTurn(editor, side)}>
				End turn
			</TldrawUiButton>
			<TldrawUiButton type="normal" onClick={newGame}>
				New game
			</TldrawUiButton>
			<span className="permissions-hint">{hint}</span>
		</>
	)
}

function PlayerEditor({ player }: { player: (typeof PLAYERS)[number] }) {
	const [editor, setEditor] = useState<Editor | null>(null)
	const store = useLocalSync({ room, user: player, onBeforeCommit, schema })
	return (
		<UserColumn
			user={player}
			editor={editor}
			controls={editor && <PlayerControls editor={editor} side={player.side} />}
		>
			<Tldraw
				store={store}
				autoFocus={false}
				shapeUtils={CUSTOM_SHAPE_UTILS}
				components={components}
				options={{ maxPages: 1 }}
				onMount={(editor) => {
					setEditor(editor)
					registerChecks(editor, player.side)
					editor.setCurrentTool('select')
					editor.zoomToBounds(
						{ x: -40, y: -40, w: BOARD_SIZE + 80, h: BOARD_SIZE + 80 },
						{ animation: { duration: 0 } }
					)
				}}
			/>
		</UserColumn>
	)
}

export default function CheckersExample() {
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
An app-level permission. `end-turn` is not a document change the SDK knows about, but declaring it
lets the "End turn" button ask `editor.can('end-turn')` like the built-in UI asks about shapes.
The diff check still enforces it, because ending a turn is a write to the document record.

[2]
The rules are plain functions that take the turn as an argument. The room passes the turn it reads
from `before`, the editor passes the turn from its own store. Whose turn it is lives in the
document record, not in React state, so the room can see it too.

[3]
One diff check for the room and both editors. On your turn you can move your own pieces and
capture (delete) the other side's. A move may change the position and the label, which is how a
piece is crowned, but not the rotation or the color. Pieces come only from the server.

[4]
The server writes the board straight into the room's storage, which skips `onBeforeCommit`. The board is
locked so that clicks pass through it to the pieces.

[5]
The permission handlers ask the same rules. Out of turn, your pieces have no handles and a drag
does nothing. On your turn, the other side's pieces have no handles, but delete is enabled.

[6]
`editor.can` returns a boolean, so the UI never sees the reason a handler gives. The original
spike showed "Not your turn!" when a selection was denied. Here selection always works, so the
example shows a hint from the same state instead.
*/
