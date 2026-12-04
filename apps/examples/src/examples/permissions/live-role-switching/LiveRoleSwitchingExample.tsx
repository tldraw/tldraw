import {
	CanvasComments,
	CommentAuthor,
	CommentTool,
	commentToolOverrides,
} from '@tldraw/commenting'
import '@tldraw/commenting/commenting.css'
import { ReactNode, useMemo, useState } from 'react'
import {
	allPermissions,
	atom,
	Atom,
	commentPermissions,
	commentSchemaRecords,
	createTLSchema,
	Editor,
	TLComponents,
	Tldraw,
	TldrawUiButton,
	TLOnBeforeCommit,
	TLPermission,
	TLRecord,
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
const STUDENT: DemoUser = { id: 'student', name: 'Student', color: '#f08c00' }

const ROLES = ['viewer', 'commenter', 'editor'] as const
type Role = (typeof ROLES)[number]

const COMMENT_TYPES = new Set<string>(['comment', 'comment-thread', 'comment-reaction'])

// [1]
function checkRole(
	role: Role,
	userId: string | null,
	diff: { added: object; updated: object; removed: object }
) {
	if (role === 'editor') return true
	const records = [
		...Object.values(diff.added),
		...Object.values(diff.updated).map(([, to]) => to),
		...Object.values(diff.removed),
	] as TLRecord[]
	for (const record of records) {
		if (record.typeName === 'user' && userId && record.id === UserRecordType.createId(userId))
			continue
		if (role === 'commenter' && COMMENT_TYPES.has(record.typeName)) continue
		return {
			reason: role === 'viewer' ? 'Viewers cannot change the board' : 'Commenters can only comment',
		}
	}
	return true
}

function withArticle(role: Role) {
	return role === 'editor' ? `an ${role}` : `a ${role}`
}

function isAllowed(role: Role, permission: TLPermission) {
	if (role === 'editor') return true
	if (role === 'commenter') return (commentPermissions as readonly string[]).includes(permission)
	return false
}

// [2]
const schema = createTLSchema({ records: commentSchemaRecords })
const roles = new Map<string, Atom<Role>>([
	[TEACHER.id, atom('teacher role', 'editor')],
	[STUDENT.id, atom('student role', 'viewer')],
])
const room = new LocalRoom({
	schema,
	onBeforeCommit: ({ diff, userId }) => {
		const role = userId ? roles.get(userId)?.get() : undefined
		return role ? checkRole(role, userId, diff) : { reason: 'You are not in this class' }
	},
})

function setRole(userId: string, role: Role) {
	roles.get(userId)!.set(role)
	room.sendToUser(userId, { type: 'role', role })
}

// [3]
function UserEditor({ user, controls }: { user: DemoUser; controls?: ReactNode }) {
	const [editor, setEditor] = useState<Editor | null>(null)
	const role = useMemo(() => atom<Role>('my role', roles.get(user.id)!.get()), [user.id])
	const onBeforeCommit = useMemo<TLOnBeforeCommit>(
		() =>
			({ diff, userId }) =>
				checkRole(role.get(), userId, diff),
		[role]
	)
	const store = useLocalSync({
		room,
		user,
		schema,
		onBeforeCommit,
		onCustomMessageReceived: (message) => {
			if (message.type === 'role') role.set(message.role)
		},
	})
	const myRole = useValue(role)
	const components = useMemo(() => componentsFor(user), [user])

	return (
		<UserColumn
			user={user}
			editor={editor}
			controls={
				<>
					<span className="permissions-hint">You are {withArticle(myRole)}</span>
					{controls}
				</>
			}
		>
			<Tldraw
				store={store}
				autoFocus={false}
				tools={tools}
				overrides={[commentToolOverrides]}
				components={components}
				onMount={(editor) => {
					setEditor(editor)
					for (const permission of allPermissions) {
						editor.registerPermissionHandler(permission, () =>
							isAllowed(role.get(), permission)
								? true
								: { reason: `You are ${withArticle(role.get())}` }
						)
					}
				}}
			/>
		</UserColumn>
	)
}

function RolePicker({ user }: { user: DemoUser }) {
	const role = useValue(roles.get(user.id)!)
	return (
		<>
			<span>{user.name} is a</span>
			{ROLES.map((r) => (
				<TldrawUiButton
					key={r}
					type="normal"
					isActive={role === r}
					onClick={() => setRole(user.id, r)}
				>
					{r}
				</TldrawUiButton>
			))}
		</>
	)
}

const tools = [CommentTool]

const resolveAuthor = (id: string): CommentAuthor =>
	[TEACHER, STUDENT].find((user) => user.id === id) ?? { name: id }

function componentsFor(user: DemoUser): TLComponents {
	return {
		TopPanel: RejectionToasts,
		InFrontOfTheCanvas: () => (
			<CanvasComments currentUserId={user.id} resolveAuthor={resolveAuthor} />
		),
	}
}

export default function LiveRoleSwitchingExample() {
	return (
		<div className="permissions-columns">
			<UserEditor user={TEACHER} controls={<RolePicker user={STUDENT} />} />
			<UserEditor user={STUDENT} />
		</div>
	)
}

/*
[1]
One check for each role. Each user can change their own user record, which the editor writes for
them. Other than that, a viewer cannot change any record of the board. A commenter can change
comment records only. An editor can change everything. The room and each editor run it on every
operation.

[2]
The room's role table. In your app it is in your database, and the room reads it for each push. The
teacher's role picker writes to it, then the room sends the new role to the student's open sessions.

[3]
Each editor keeps its own copy of its role, so that the UI can change at once. It starts from the
room's table, like a role that your app loads with the page, and changes when a message from the
room comes in. The permission handlers read it, so the toolbar, the menus and the comment UI follow
the role while you watch.
*/
