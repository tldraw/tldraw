import { useState } from 'react'
import {
	atom,
	Atom,
	Editor,
	TLComponents,
	TLDOCUMENT_ID,
	TLDocument,
	Tldraw,
	TldrawUiButton,
	TLOnBeforeCommit,
	useEditor,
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
	serverWrite,
} from '../../../permissions-fixtures/games'
import { LocalRoom } from '../../../permissions-fixtures/local-room'

const PLAYERS: DemoUser[] = [
	{ id: 'player-1', name: 'Player 1', color: '#d04000' },
	{ id: 'player-2', name: 'Player 2', color: '#0055cc' },
]

const WORDS = ['elephant', 'lighthouse', 'submarine', 'umbrella', 'volcano', 'windmill', 'cactus']

interface GameState {
	drawerId: string
	round: number
}

// [1]
const onBeforeCommit: TLOnBeforeCommit = ({ diff, userId, before }) => {
	const { drawerId } = getGameState<GameState>(before)
	for (const { from, to } of changesOf(diff)) {
		const record = (to ?? from)!
		if (record.typeName === 'document') return { reason: 'Only the host starts a round' }
		if (record.typeName === 'shape' && userId !== drawerId) {
			return { reason: 'Only the drawer can draw' }
		}
	}
	return true
}

const room = new LocalRoom({ onBeforeCommit })

// [2]
const server = {
	round: 0,
	drawerId: PLAYERS[0].id,
	word: WORDS[0],
	/** Your API: it gives the word to the drawer and nobody else. */
	fetchWord(userId: string) {
		return userId === this.drawerId ? this.word : null
	},
	nextRound() {
		this.round++
		this.drawerId = PLAYERS[this.round % PLAYERS.length].id
		this.word = WORDS[this.round % WORDS.length]
		const state: GameState = { drawerId: this.drawerId, round: this.round }
		serverWrite(room, (store) => {
			for (const record of store.getAll()) {
				if (record.typeName === 'shape') store.delete(record)
			}
			const doc = store.get(TLDOCUMENT_ID) as TLDocument
			store.put({ ...doc, meta: { ...doc.meta, ...state } })
		})
		for (const player of PLAYERS) {
			room.sendToUser(player.id, { type: 'word', word: this.fetchWord(player.id) })
		}
	},
}
serverWrite(room, (store) => {
	const doc = store.get(TLDOCUMENT_ID) as TLDocument
	const state: GameState = { drawerId: server.drawerId, round: server.round }
	store.put({ ...doc, meta: { ...doc.meta, ...state } })
})

// [3]
function registerChecks(editor: Editor, userId: string) {
	const isDrawer = () => getGameState<GameState>(editorReader(editor)).drawerId === userId
	const onlyDrawer = () => (isDrawer() ? true : { reason: 'Only the drawer can draw' })
	editor.registerPermissionHandler('create-shapes', onlyDrawer)
	editor.registerPermissionHandler('edit-shapes', onlyDrawer)
	editor.registerPermissionHandler('delete-shapes', onlyDrawer)
}

const words = new Map<string, Atom<string | null>>(
	PLAYERS.map((p) => [p.id, atom(`word for ${p.id}`, server.fetchWord(p.id))])
)

function makeComponents(userId: string): TLComponents {
	return {
		TopPanel: () => (
			<>
				<RejectionToasts />
				<WordCard userId={userId} />
			</>
		),
	}
}

// [4]
function WordCard({ userId }: { userId: string }) {
	const editor = useEditor()
	const word = useValue(words.get(userId)!)
	const round = useValue('round', () => getGameState<GameState>(editorReader(editor)).round ?? 0, [
		editor,
	])
	return (
		<div className="permissions-panel tlui-menu">
			Round {round + 1}: {word ? <strong>Draw “{word}”</strong> : 'Guess what they are drawing'}
		</div>
	)
}

const PLAYER_COMPONENTS = Object.fromEntries(PLAYERS.map((p) => [p.id, makeComponents(p.id)]))

function PlayerEditor({ player }: { player: DemoUser }) {
	const [editor, setEditor] = useState<Editor | null>(null)
	const store = useLocalSync({
		room,
		user: player,
		onBeforeCommit,
		onCustomMessageReceived(message) {
			if (message.type === 'word') words.get(player.id)!.set(message.word)
		},
	})
	const isDrawer = useValue(
		'is drawer',
		() => (editor ? getGameState<GameState>(editorReader(editor)).drawerId === player.id : false),
		[editor, player.id]
	)
	return (
		<UserColumn
			user={player}
			editor={editor}
			controls={
				<>
					<span className="permissions-hint">{isDrawer ? 'Drawer' : 'Guesser'}</span>
					<TldrawUiButton type="normal" onClick={() => server.nextRound()}>
						Next round
					</TldrawUiButton>
				</>
			}
		>
			<Tldraw
				store={store}
				autoFocus={false}
				components={PLAYER_COMPONENTS[player.id]}
				options={{ maxPages: 1 }}
				onMount={(editor) => {
					setEditor(editor)
					registerChecks(editor, player.id)
				}}
			/>
		</UserColumn>
	)
}

export default function PictionaryExample() {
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
One diff check for the room and both editors. Only the drawer can change shapes. Clients can't
change the document record, where the drawer lives, so a guesser can't make themselves the drawer.

[2]
The original spike stored the word in a shape and hid it from the guesser with a `view-shape`
rule. v1 has no read checks: every record in the room goes to every client, so a hidden shape is
still in the guesser's store, and devtools can read it. The word therefore stays out of the
document. The drawer's client gets it from your API on load and from a custom message when a round
starts. The round change itself is a server write, which clears the board
and passes the pen.

[3]
The handlers read the drawer from the editor's store, which is reactive. When the server passes
the pen, the default toolbar disables the drawing tools for the new guesser and enables them for
the new drawer. The original spike needed a custom guesser toolbar and a `use-tool` rule for this.

[4]
The word is UI, not a shape: a panel that reads the player's word atom.
*/
