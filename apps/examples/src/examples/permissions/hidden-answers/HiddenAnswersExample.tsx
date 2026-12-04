import { useState } from 'react'
import {
	Box,
	createShapeId,
	Editor,
	TLComponents,
	Tldraw,
	TLEditorOptions,
	TLOnBeforeCommit,
	TLRecord,
	TLRecordReader,
	TLRejection,
	TLShape,
	toRichText,
	UserRecordType,
	useValue,
} from 'tldraw'
import 'tldraw/tldraw.css'
import {
	DemoUser,
	RejectionToasts,
	UserColumn,
	useLocalSync,
} from '../../../permissions-fixtures/demo'
import { LocalRoom } from '../../../permissions-fixtures/local-room'
import './hidden-answers.css'

const TEACHER: DemoUser = { id: 'teacher', name: 'Teacher', color: '#2f9e44' }
const STUDENTS: DemoUser[] = [
	{ id: 'sam', name: 'Sam', color: '#7048e8' },
	{ id: 'ana', name: 'Ana', color: '#e8590c' },
	{ id: 'leo', name: 'Leo', color: '#1971c2' },
]
const EVERYONE = [TEACHER, ...STUDENTS]

const QUESTION_ID = createShapeId('question')
const FRAME_W = 420
const FRAME_H = 280
const GAP = 40
const TOP = 100
const CLASS_BOUNDS = new Box(0, 0, FRAME_W * 2 + GAP, TOP + FRAME_H * 2 + GAP)

function authorOf(shape: TLShape) {
	return shape.meta.authorId as string | undefined
}

function isRevealed(editor: Editor) {
	return editor.getDocumentSettings().meta.revealed === true
}

// [1]
function getShapeVisibilityFor(user: DemoUser): TLEditorOptions['getShapeVisibility'] {
	return (shape, editor) => {
		if (user.id === TEACHER.id || isRevealed(editor)) return 'inherit'
		if (shape.meta.shared || authorOf(shape) === user.id) return 'inherit'
		return 'hidden'
	}
}

// The person whose frame a shape is in. A shape inside a frame has the frame as its parent.
function sectionOf(records: TLRecordReader, shape: TLShape) {
	let parent = records.get(shape.parentId)
	while (parent?.typeName === 'shape') {
		if (parent.meta.sectionOf) return parent.meta.sectionOf as string
		parent = records.get(parent.parentId)
	}
	return undefined
}

// [2]
function checkRecord(
	userId: string,
	from: TLRecord | undefined,
	to: TLRecord | undefined,
	after: TLRecordReader
): true | TLRejection {
	const record = (to ?? from)!
	switch (record.typeName) {
		case 'shape': {
			const shapes = [from, to].filter(Boolean) as TLShape[]
			if (!shapes.every((shape) => authorOf(shape) === userId)) {
				return { reason: 'You can change only your own work' }
			}
			if (to && sectionOf(after, to as TLShape) !== userId) {
				return { reason: 'Show your work inside your own frame' }
			}
			return true
		}
		case 'document':
			return { reason: 'Only your teacher can reveal the answers' }
		case 'asset':
			return true
		case 'user':
			return record.id === UserRecordType.createId(userId) || { reason: 'This is not you' }
		default:
			return { reason: 'Only your teacher can change this' }
	}
}

const onBeforeCommit: TLOnBeforeCommit = ({ diff, userId, after }) => {
	if (userId === TEACHER.id) return true
	if (!userId) return { reason: 'You are not in this class' }
	const changes: [TLRecord | undefined, TLRecord | undefined][] = [
		...Object.values(diff.added).map((to) => [undefined, to] as [undefined, TLRecord]),
		...Object.values(diff.updated),
		...Object.values(diff.removed).map((from) => [from, undefined] as [TLRecord, undefined]),
	]
	for (const [from, to] of changes) {
		const result = checkRecord(userId, from, to, after)
		if (result !== true) return result
	}
	return true
}

const room = new LocalRoom({ onBeforeCommit })

// [3]
function setUpClass(editor: Editor) {
	if (editor.getShape(QUESTION_ID)) return
	editor.run(() => {
		editor.createShape({
			id: QUESTION_ID,
			type: 'text',
			x: 0,
			y: 0,
			meta: { shared: true },
			props: { size: 'l', richText: toRichText('Solve for x:  x + 1 = 2') },
		})
		EVERYONE.forEach((user, i) => {
			editor.createShape({
				id: createShapeId(`frame-${user.id}`),
				type: 'frame',
				x: (i % 2) * (FRAME_W + GAP),
				y: TOP + Math.floor(i / 2) * (FRAME_H + GAP),
				meta: { shared: true, sectionOf: user.id },
				props: {
					w: FRAME_W,
					h: FRAME_H,
					name: user.id === TEACHER.id ? "Teacher's answer" : `${user.name}'s work`,
				},
			})
		})
	})
}

// [4]
function registerChecks(editor: Editor, user: DemoUser) {
	editor.sideEffects.registerBeforeCreateHandler('shape', (shape, source) => {
		if (source !== 'user') return shape
		return { ...shape, meta: { ...shape.meta, authorId: user.id } }
	})
	if (user.id === TEACHER.id) return

	function canChangeShapes(data?: { shapes: TLShape[] }) {
		const shapes = data?.shapes ?? editor.getSelectedShapes()
		return (
			shapes.every((shape) => authorOf(shape) === user.id) || {
				reason: 'You can change only your own work',
			}
		)
	}
	editor.registerPermissionHandler('edit-shapes', canChangeShapes)
	editor.registerPermissionHandler('delete-shapes', canChangeShapes)
}

function zoomToClass(editor: Editor) {
	const fit = () => editor.zoomToBounds(CLASS_BOUNDS, { inset: 16, immediate: true })
	if (editor.getShape(QUESTION_ID)) {
		fit()
		return
	}
	const stop = editor.store.listen(() => {
		if (!editor.getShape(QUESTION_ID)) return
		stop()
		fit()
	})
}

function UserEditor({ user }: { user: DemoUser }) {
	const [editor, setEditor] = useState<Editor | null>(null)
	const [getShapeVisibility] = useState(() => getShapeVisibilityFor(user))
	const store = useLocalSync({ room, user, onBeforeCommit })

	return (
		<UserColumn
			user={user}
			editor={editor}
			controls={
				editor &&
				(user.id === TEACHER.id ? (
					<RevealButton editor={editor} />
				) : (
					<StudentHint editor={editor} />
				))
			}
		>
			<Tldraw
				store={store}
				autoFocus={false}
				components={components}
				getShapeVisibility={getShapeVisibility}
				onMount={(editor) => {
					setEditor(editor)
					registerChecks(editor, user)
					if (user.id === TEACHER.id) setUpClass(editor)
					zoomToClass(editor)
				}}
			/>
		</UserColumn>
	)
}

function RevealButton({ editor }: { editor: Editor }) {
	const revealed = useValue('revealed', () => isRevealed(editor), [editor])
	return (
		<>
			<button
				className="tlui-button"
				data-isactive={revealed}
				onClick={() => {
					const { meta } = editor.getDocumentSettings()
					editor.updateDocumentSettings({ meta: { ...meta, revealed: !revealed } })
				}}
			>
				{revealed ? 'Hide answers' : 'Reveal answers'}
			</button>
			<span className="permissions-hint">
				{revealed ? 'Everyone can see every answer' : 'Only you can see every answer'}
			</span>
		</>
	)
}

// [5]
function StudentHint({ editor }: { editor: Editor }) {
	const hint = useValue(
		'student hint',
		() => {
			if (isRevealed(editor)) return 'Answers revealed: compare your work'
			const hidden = editor
				.getCurrentPageShapes()
				.filter((shape) => editor.isShapeHidden(shape)).length
			return hidden
				? `${hidden} hidden ${hidden === 1 ? 'shape' : 'shapes'} until your teacher reveals them`
				: 'Show your work in your frame'
		},
		[editor]
	)
	return <span className="permissions-hint">{hint}</span>
}

const components: TLComponents = { TopPanel: RejectionToasts }

export default function HiddenAnswersExample() {
	return (
		<div className="hidden-answers-grid">
			{EVERYONE.map((user) => (
				<UserEditor key={user.id} user={user} />
			))}
		</div>
	)
}

/*
[1]
Each editor decides what its user sees. The teacher sees everything. Before the reveal, a student
sees the shapes marked `shared` (the question and the frames) and their own shapes, and the other
shapes are hidden. A hidden shape is not drawn, and the user cannot select it, hit it, or bind an
arrow to it. The editor caches the answer for each shape and works it out again when the shape or
the `revealed` flag changes.

[2]
One check for the room and for each editor. The teacher can change everything. A student can add,
change and delete only shapes that name them as the author, and cannot change the document, so
cannot set `revealed`. A student's shapes must stay inside their own frame, so that the teacher can
tell whose work is whose. The editor makes a new shape a child of the frame under it, and the frame
clips its children, so the check only needs the shape's parents: it works in the room, which has no
geometry.

[3]
The teacher's editor sets up the class the first time: the question, and a frame for each person.
In your app, your server would make these records when it makes the room.

[4]
A side effect stamps the author on each shape that a user makes. The permission handlers tell a
student's UI that the question, the frames and the other students' shapes cannot be changed.

[5]
`editor.isShapeHidden` gives the result of `getShapeVisibility`, with hidden parents taken into
account, so the hint can count what the student cannot see yet.
*/
