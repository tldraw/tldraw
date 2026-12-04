import { useState } from 'react'
import {
	createShapeId,
	Editor,
	PageRecordType,
	TLComponents,
	Tldraw,
	TLOnBeforeCommit,
	TLPage,
	TLPageId,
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

const TEACHER: DemoUser = { id: 'teacher', name: 'Teacher', color: '#2f9e44' }
const SAM: DemoUser = { id: 'sam', name: 'Sam', color: '#7048e8' }

const STUDENT_PAGES = [
	{ id: PageRecordType.createId('sam'), name: "Sam's page", studentId: 'sam' },
	{ id: PageRecordType.createId('ana'), name: "Ana's page", studentId: 'ana' },
]

function studentOf(page: TLPage | undefined) {
	return page?.meta.studentId as string | undefined
}

// [1]
function pageOf(records: TLRecordReader, shape: TLShape) {
	let parent = records.get(shape.parentId)
	while (parent?.typeName === 'shape') parent = records.get(parent.parentId)
	return parent?.typeName === 'page' ? parent : undefined
}

function checkRecord(
	userId: string,
	record: TLRecord,
	records: TLRecordReader
): true | TLRejection {
	switch (record.typeName) {
		case 'page':
			return { reason: 'Only your teacher can change pages' }
		case 'shape':
			return studentOf(pageOf(records, record)) === userId || { reason: 'This is not your page' }
		case 'binding': {
			const from = records.get(record.fromId)
			return from?.typeName !== 'shape' || checkRecord(userId, from, records)
		}
		case 'asset':
			return true
		case 'user':
			return record.id === UserRecordType.createId(userId) || { reason: 'This is not you' }
		default:
			return { reason: 'Only your teacher can change this' }
	}
}

// [2]
const onBeforeCommit: TLOnBeforeCommit = ({ diff, userId, before, after }) => {
	if (userId === TEACHER.id) return true
	if (!userId) return { reason: 'You are not in this class' }

	for (const to of Object.values(diff.added)) {
		const result = checkRecord(userId, to, after)
		if (result !== true) return result
	}

	for (const [from, to] of Object.values(diff.updated)) {
		const resultBefore = checkRecord(userId, from, before)
		if (resultBefore !== true) return resultBefore
		const resultAfter = checkRecord(userId, to, after)
		if (resultAfter !== true) return resultAfter
	}

	for (const from of Object.values(diff.removed)) {
		const result = checkRecord(userId, from, before)
		if (result !== true) return result
	}

	return true
}

const room = new LocalRoom({ onBeforeCommit })

// [3]
function setUpClass(editor: Editor) {
	if (editor.getPage(STUDENT_PAGES[0].id)) return
	const worksheet = editor.getPages()[0]
	editor.run(() => {
		editor.updatePage({ id: worksheet.id, name: 'Worksheet' })
		editor.createShape({
			id: createShapeId('task'),
			type: 'text',
			parentId: worksheet.id,
			x: 100,
			y: 100,
			props: { richText: toRichText('Draw a house on your own page') },
		})
		for (const { id, name, studentId } of STUDENT_PAGES) {
			editor.createPage({ id, name, meta: { studentId } })
		}
	})
}

// [4]
function registerStudentChecks(editor: Editor, user: DemoUser) {
	const isMine = (pageId: TLPageId | undefined) =>
		studentOf(pageId ? editor.getPage(pageId) : undefined) === user.id
	const notYourPage = { reason: 'This is not your page' }
	const teacherOnly = { reason: 'Only your teacher can change pages' }

	function canChangeShapes(data?: { shapes: TLShape[] }) {
		const shapes = data?.shapes ?? editor.getSelectedShapes()
		return shapes.every((shape) => isMine(editor.getAncestorPageId(shape))) || notYourPage
	}

	editor.registerPermissionHandler('create-shapes', () =>
		isMine(editor.getCurrentPageId()) ? true : notYourPage
	)
	editor.registerPermissionHandler('edit-shapes', canChangeShapes)
	editor.registerPermissionHandler('delete-shapes', canChangeShapes)
	editor.registerPermissionHandler('create-page', () => teacherOnly)
	editor.registerPermissionHandler('edit-page', () => teacherOnly)
	editor.registerPermissionHandler('delete-page', () => teacherOnly)
}

function UserEditor({ user }: { user: DemoUser }) {
	const [editor, setEditor] = useState<Editor | null>(null)
	const isTeacher = user.id === TEACHER.id
	const store = useLocalSync({ room, user, onBeforeCommit })

	return (
		<UserColumn
			user={user}
			editor={editor}
			controls={editor && <PageHint editor={editor} user={user} />}
		>
			<Tldraw
				store={store}
				autoFocus={false}
				components={components}
				onMount={(editor) => {
					setEditor(editor)
					if (isTeacher) setUpClass(editor)
					else registerStudentChecks(editor, user)
				}}
			/>
		</UserColumn>
	)
}

function PageHint({ editor, user }: { editor: Editor; user: DemoUser }) {
	const hint = useValue(
		'page hint',
		() => {
			if (user.id === TEACHER.id) return 'You can change every page'
			const page = editor.getCurrentPage()
			return studentOf(page) === user.id
				? 'This is your page: draw here'
				: `${page.name}: you can look, but not change it`
		},
		[editor, user.id]
	)
	return <span className="permissions-hint">{hint}</span>
}

const components: TLComponents = { TopPanel: RejectionToasts }

export default function ClassroomPagesExample() {
	return (
		<div className="permissions-columns">
			<UserEditor user={TEACHER} />
			<UserEditor user={SAM} />
		</div>
	)
}

/*
[1]
The page that a shape is on. A shape's parent can be another shape, for example a frame or a group,
so walk up to the page. The check reads the records through `before` or `after`, so that it sees
the parents that go with each version of the shape.

[2]
One check for the room and for each editor. The teacher can change everything. A student can change
a shape only if both the old and the new version are on the student's own page, so the student
cannot move a shape into or out of their page. A student can change their own user record, which
the editor writes for each user. Pages and the document are the teacher's.

[3]
The teacher's editor sets up the class the first time: it renames the first page to "Worksheet",
adds the task, and makes a page for each student. `meta.studentId` says whose page it is. In your
app, your server would make these records when it makes the room.

[4]
The permission handlers tell the student's UI what it can do on the current page. On the worksheet
and on Ana's page the drawing tools are disabled and the shapes cannot be selected for change. On
Sam's page everything is enabled. The page menu cannot add, rename or delete pages.
*/
