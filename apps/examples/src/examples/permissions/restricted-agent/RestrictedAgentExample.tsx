import { useState } from 'react'
import { Editor, TLComponents, Tldraw, TldrawUiButton, TLOnBeforeCommit, TLShape } from 'tldraw'
import 'tldraw/tldraw.css'
import {
	DemoUser,
	RejectionToasts,
	UserColumn,
	useLocalSync,
} from '../../../permissions-fixtures/demo'
import { LocalRoom } from '../../../permissions-fixtures/local-room'

const ALICE: DemoUser = { id: 'alice', name: 'Alice', color: '#e03131' }
const BOB: DemoUser = { id: 'bob', name: 'Bob', color: '#1971c2' }
const AGENT: DemoUser = { id: 'alice-agent', name: "Alice's agent", color: '#9c36b5' }

// [1]
const agents = new Map([[AGENT.id, { actsFor: ALICE.id, shapeKinds: ['rectangle'] }]])

function ownerOf(shape: TLShape) {
	return shape.meta.ownerId as string | undefined
}

function kindOf(shape: TLShape) {
	return shape.type === 'geo' ? (shape.props as { geo: string }).geo : shape.type
}

function nameOf(userId: string | undefined) {
	return [ALICE, BOB].find((user) => user.id === userId)?.name ?? 'someone else'
}

// [2]
const checkOwnership: TLOnBeforeCommit = ({ diff, userId }) => {
	for (const to of Object.values(diff.added)) {
		if (to.typeName === 'shape' && ownerOf(to) !== userId) {
			return { reason: 'A new shape must name its owner' }
		}
	}
	for (const [from, to] of Object.values(diff.updated)) {
		if (from.typeName !== 'shape' || to.typeName !== 'shape') continue
		if (ownerOf(from) !== userId)
			return { reason: `This shape belongs to ${nameOf(ownerOf(from))}` }
		if (ownerOf(to) !== userId) return { reason: 'You cannot change the owner of a shape' }
	}
	for (const from of Object.values(diff.removed)) {
		if (from.typeName === 'shape' && ownerOf(from) !== userId) {
			return { reason: `This shape belongs to ${nameOf(ownerOf(from))}` }
		}
	}
	return true
}

// [3]
const onBeforeCommit: TLOnBeforeCommit = (commit) => {
	const agent = commit.userId ? agents.get(commit.userId) : undefined
	const asUser = checkOwnership({ ...commit, userId: agent?.actsFor ?? commit.userId })
	if (asUser !== true || !agent) return asUser
	for (const to of Object.values(commit.diff.added)) {
		if (to.typeName === 'shape' && !agent.shapeKinds.includes(kindOf(to))) {
			return { reason: 'This agent can only add rectangles' }
		}
	}
	return true
}

const room = new LocalRoom({ onBeforeCommit })

function stampOwner(editor: Editor, ownerId: string) {
	editor.sideEffects.registerBeforeCreateHandler('shape', (shape, source) => {
		if (source !== 'user') return shape
		return { ...shape, meta: { ...shape.meta, ownerId } }
	})
}

function UserEditor({ user }: { user: DemoUser }) {
	const [editor, setEditor] = useState<Editor | null>(null)
	const store = useLocalSync({ room, user, onBeforeCommit: checkOwnership })
	return (
		<UserColumn user={user} editor={editor}>
			<Tldraw
				store={store}
				autoFocus={false}
				components={components}
				onMount={(editor) => {
					setEditor(editor)
					stampOwner(editor, user.id)
				}}
			/>
		</UserColumn>
	)
}

// [4]
function AgentEditor() {
	const [editor, setEditor] = useState<Editor | null>(null)
	const store = useLocalSync({ room, user: AGENT })

	function addShape(geo: 'rectangle' | 'ellipse') {
		const x = 100 + Math.random() * 300
		const y = 100 + Math.random() * 300
		editor?.createShape({ type: 'geo', x, y, props: { geo, color: 'violet' } })
	}
	function moveShapesOf(ownerId: string) {
		if (!editor) return
		const ids = editor
			.getCurrentPageShapes()
			.filter((shape) => ownerOf(shape) === ownerId)
			.map((shape) => shape.id)
		editor.nudgeShapes(ids, { x: 40, y: 0 })
	}

	return (
		<UserColumn
			user={AGENT}
			editor={editor}
			controls={
				<>
					<TldrawUiButton type="normal" onClick={() => addShape('rectangle')}>
						Add rectangle
					</TldrawUiButton>
					<TldrawUiButton type="normal" onClick={() => addShape('ellipse')}>
						Add ellipse
					</TldrawUiButton>
					<TldrawUiButton type="normal" onClick={() => moveShapesOf(ALICE.id)}>
						Move Alice&apos;s
					</TldrawUiButton>
					<TldrawUiButton type="normal" onClick={() => moveShapesOf(BOB.id)}>
						Move Bob&apos;s
					</TldrawUiButton>
				</>
			}
		>
			<Tldraw
				store={store}
				autoFocus={false}
				components={components}
				onMount={(editor) => {
					setEditor(editor)
					stampOwner(editor, ALICE.id)
				}}
			/>
		</UserColumn>
	)
}

const components: TLComponents = { TopPanel: RejectionToasts }

export default function RestrictedAgentExample() {
	return (
		<div className="permissions-columns">
			<UserEditor user={ALICE} />
			<AgentEditor />
			<UserEditor user={BOB} />
		</div>
	)
}

/*
[1]
The server keeps which user each agent acts for, and the agent's own limits. In your app, the user
makes the agent, and your server stores this when it gives the agent its id.

[2]
The ownership check from the shape ownership example. A user can change and delete only the shapes
that name them as the owner.

[3]
The room's check. For an agent, it first runs the user's check as the user that the agent acts for,
so the agent never gets more rights than that user. Then it applies the agent's own limits. For a
user, only the user's check runs.

[4]
The agent's editor stamps Alice as the owner, because the agent works for her. It has no checks of
its own: the room's answer comes back as a rejection, and the editor reverts the change and emits
`'commit-rejected'` with the reason. In your app, the agent runs on your server or in the user's
browser and connects to the room like any client.
*/
