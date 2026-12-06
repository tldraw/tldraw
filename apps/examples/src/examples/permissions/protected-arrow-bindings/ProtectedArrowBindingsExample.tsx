import { useMemo, useState } from 'react'
import {
	ArrowShapeUtil,
	atom,
	Atom,
	createShapeId,
	Editor,
	TLComponents,
	Tldraw,
	TLOnBeforeCommit,
	TLRecord,
	TLShape,
	TLShapeUtilCanBindOpts,
	toRichText,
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

const TEACHER: DemoUser = { id: 'teacher', name: 'Teacher', color: '#2f9e44' }
const STUDENT: DemoUser = { id: 'student', name: 'Student', color: '#7048e8' }

function isProtected(shape: TLRecord | { type: string } | undefined) {
	return !!shape && 'typeName' in shape && shape.typeName === 'shape' && !!shape.meta.protected
}

// [1]
const onBeforeCommit: TLOnBeforeCommit = ({ diff, userId, after }) => {
	if (userId === TEACHER.id) return true
	for (const to of Object.values(diff.added)) {
		if (isProtected(to)) return { reason: 'Only your teacher can protect shapes' }
	}
	for (const [from, to] of Object.values(diff.updated)) {
		if (isProtected(from) || isProtected(to)) {
			return { reason: 'This shape is protected' }
		}
	}
	for (const from of Object.values(diff.removed)) {
		if (isProtected(from)) return { reason: 'This shape is protected' }
	}
	const bindings = [
		...Object.values(diff.added),
		...Object.values(diff.updated).map(([, to]) => to),
	]
	for (const binding of bindings) {
		if (binding.typeName === 'binding' && isProtected(after.get(binding.toId))) {
			return { reason: 'You cannot connect an arrow to a protected shape' }
		}
	}
	return true
}

const room = new LocalRoom({ onBeforeCommit })

// [2]
function makeArrowShapeUtil(checksOff: Atom<boolean>) {
	return class extends ArrowShapeUtil {
		override canBind(opts: TLShapeUtilCanBindOpts) {
			if (!checksOff.get() && isProtected(opts.toShape)) return false
			return super.canBind(opts)
		}
	}
}

// [3]
function setUpWorksheet(editor: Editor) {
	const ids = [createShapeId('question-1'), createShapeId('question-2')]
	if (editor.getShape(ids[0])) return
	editor.createShapes(
		ids.map((id, i) => ({
			id,
			type: 'geo',
			x: 100 + i * 300,
			y: 100,
			meta: { protected: true },
			props: { w: 200, h: 120, color: 'green', richText: toRichText(`Question ${i + 1}`) },
		}))
	)
}

function registerStudentChecks(editor: Editor, checksOff: Atom<boolean>) {
	function canChangeShapes(data?: { shapes: TLShape[] }) {
		if (checksOff.get()) return true
		const shapes = data?.shapes ?? editor.getSelectedShapes()
		return !shapes.some(isProtected) || { reason: 'This shape is protected' }
	}
	editor.registerPermissionHandler('edit-shapes', canChangeShapes)
	editor.registerPermissionHandler('delete-shapes', canChangeShapes)
}

function UserEditor({ user }: { user: DemoUser }) {
	const [editor, setEditor] = useState<Editor | null>(null)
	const isTeacher = user.id === TEACHER.id
	const checksOff = useMemo(() => atom('client checks off', false), [])
	const shapeUtils = useMemo(
		() => (isTeacher ? [] : [makeArrowShapeUtil(checksOff)]),
		[isTeacher, checksOff]
	)
	const editorOnBeforeCommit = useMemo<TLOnBeforeCommit>(
		() => (commit) => (checksOff.get() ? undefined : onBeforeCommit(commit)),
		[checksOff]
	)
	const store = useLocalSync({ room, user, onBeforeCommit: editorOnBeforeCommit })
	const isOff = useValue(checksOff)

	return (
		<UserColumn
			user={user}
			editor={editor}
			controls={
				isTeacher ? (
					<span className="permissions-hint">You can change the worksheet</span>
				) : (
					<label>
						<input
							type="checkbox"
							checked={isOff}
							onChange={(e) => checksOff.set(e.currentTarget.checked)}
						/>{' '}
						Turn off this client&apos;s checks
					</label>
				)
			}
		>
			<Tldraw
				store={store}
				shapeUtils={shapeUtils}
				autoFocus={false}
				components={components}
				onMount={(editor) => {
					setEditor(editor)
					if (isTeacher) setUpWorksheet(editor)
					else registerStudentChecks(editor, checksOff)
				}}
			/>
		</UserColumn>
	)
}

const components: TLComponents = { TopPanel: RejectionToasts }

export default function ProtectedArrowBindingsExample() {
	return (
		<div className="permissions-columns">
			<UserEditor user={TEACHER} />
			<UserEditor user={STUDENT} />
		</div>
	)
}

/*
[1]
One check for the room and for each editor. The teacher can change everything. The student cannot
make, change or delete a protected shape, and cannot add or change a binding to one. A binding's
target can be new in the same operation, so the check reads it with `after.get`. A drag with the
arrow tool is many operations, so a rejection reverts only the one that connects the arrow.

When the teacher moves a protected box, the arrows that are bound to it change in the same
operation. The teacher's check allows all of it.

[2]
The arrow tool asks `canBind` before it snaps to a shape, so the student's arrow never snaps to a
protected box. The arrow is still drawn, and it stays free. This is the UI side of the binding rule:
`TLPermissions` has no permission for bindings, and `canBind` already does this job.

[3]
The teacher's editor makes the worksheet the first time. `meta.protected` marks the protected
shapes. In your app, your server would make these records when it makes the room.
*/
