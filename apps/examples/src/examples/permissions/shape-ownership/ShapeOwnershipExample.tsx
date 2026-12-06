import { useMemo, useState } from 'react'
import { atom, Editor, TLComponents, Tldraw, TLOnBeforeCommit, TLShape, useValue } from 'tldraw'
import 'tldraw/tldraw.css'
import {
	DemoUser,
	RejectionToasts,
	UserColumn,
	useLocalSync,
} from '../../../permissions-fixtures/demo'
import { LocalRoom } from '../../../permissions-fixtures/local-room'

const USERS: DemoUser[] = [
	{ id: 'alice', name: 'Alice', color: '#e03131' },
	{ id: 'bob', name: 'Bob', color: '#1971c2' },
]

function ownerOf(shape: TLShape) {
	return shape.meta.ownerId as string | undefined
}

function nameOf(userId: string | undefined) {
	return USERS.find((user) => user.id === userId)?.name ?? 'someone else'
}

// [1]
const onBeforeCommit: TLOnBeforeCommit = ({ diff, userId }) => {
	for (const to of Object.values(diff.added)) {
		if (to.typeName === 'shape' && ownerOf(to) !== userId) {
			return { reason: 'A new shape must name you as its owner' }
		}
	}
	for (const [from, to] of Object.values(diff.updated)) {
		if (from.typeName !== 'shape' || to.typeName !== 'shape') continue
		if (ownerOf(from) !== userId) {
			return { reason: `This shape belongs to ${nameOf(ownerOf(from))}` }
		}
		if (ownerOf(to) !== userId) {
			return { reason: 'You cannot change the owner of a shape' }
		}
	}
	for (const from of Object.values(diff.removed)) {
		if (from.typeName === 'shape' && ownerOf(from) !== userId) {
			return { reason: `This shape belongs to ${nameOf(ownerOf(from))}` }
		}
	}
	return true
}

// [2]
const room = new LocalRoom({ onBeforeCommit })

// [3]
function registerChecks(editor: Editor, user: DemoUser, clientChecksOff: () => boolean) {
	editor.sideEffects.registerBeforeCreateHandler('shape', (shape, source) => {
		if (source !== 'user') return shape
		return { ...shape, meta: { ...shape.meta, ownerId: user.id } }
	})

	function canChangeShapes(data?: { shapes: TLShape[] }) {
		if (clientChecksOff()) return true
		const shapes = data?.shapes ?? editor.getSelectedShapes()
		const other = shapes.find((shape) => ownerOf(shape) !== user.id)
		if (other) return { reason: `This shape belongs to ${nameOf(ownerOf(other))}` }
		return true
	}
	editor.registerPermissionHandler('edit-shapes', canChangeShapes)
	editor.registerPermissionHandler('delete-shapes', canChangeShapes)
}

function UserEditor({ user }: { user: DemoUser }) {
	const [editor, setEditor] = useState<Editor | null>(null)
	// [4]
	const clientChecksOff = useMemo(() => atom('client checks off', false), [])
	const editorOnBeforeCommit = useMemo<TLOnBeforeCommit>(
		() => (commit) => (clientChecksOff.get() ? undefined : onBeforeCommit(commit)),
		[clientChecksOff]
	)
	const store = useLocalSync({ room, user, onBeforeCommit: editorOnBeforeCommit })
	const checksOff = useValue(clientChecksOff)

	return (
		<UserColumn
			user={user}
			editor={editor}
			controls={
				<>
					<label>
						<input
							type="checkbox"
							checked={checksOff}
							onChange={(e) => clientChecksOff.set(e.currentTarget.checked)}
						/>{' '}
						Turn off this client&apos;s checks
					</label>
					{editor && <SelectionHint editor={editor} user={user} />}
				</>
			}
		>
			<Tldraw
				store={store}
				autoFocus={false}
				components={components}
				onMount={(editor) => {
					setEditor(editor)
					registerChecks(editor, user, () => clientChecksOff.get())
				}}
			/>
		</UserColumn>
	)
}

function SelectionHint({ editor, user }: { editor: Editor; user: DemoUser }) {
	const hint = useValue(
		'selection hint',
		() => {
			const shapes = editor.getSelectedShapes()
			if (!shapes.length) return 'Select a shape'
			const other = shapes.find((shape) => ownerOf(shape) !== user.id)
			return other ? `${nameOf(ownerOf(other))} owns a selected shape` : 'You own the selection'
		},
		[editor, user.id]
	)
	return <span className="permissions-hint">{hint}</span>
}

const components: TLComponents = { TopPanel: RejectionToasts }

export default function ShapeOwnershipExample() {
	return (
		<div className="permissions-columns">
			{USERS.map((user) => (
				<UserEditor key={user.id} user={user} />
			))}
		</div>
	)
}

/*
[1]
One diff check, used by the room and by each editor. `from` is the shape before the change, so a
user must own a shape to change or delete it, and cannot take a shape over by changing its owner.
A new shape must name the user who made it. The room never rewrites a push, so it rejects a wrong
stamp instead of fixing it.

[2]
The room runs in the browser, so that you can see both users at once. In your app it runs on your
server, and it gets each session's `userId` from your auth when the client connects. Its answer is
the one that counts.

[3]
A side effect stamps the owner on each shape that this user makes. The stamp comes from the
client, which is why the diff check checks it. The permission handlers tell the UI what the user
can do before they try: select Alice's shape as Bob, and it has no handles, a drag does nothing,
and delete is disabled.

[4]
Turn off a client's checks to act like a modified client. Its UI then lets you change any shape,
and its edits go to the room. The room rejects them, and the client reverts them and shows the
room's reason.
*/
