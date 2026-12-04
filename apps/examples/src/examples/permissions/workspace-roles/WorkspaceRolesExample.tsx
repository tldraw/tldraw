import { ReactNode, useMemo, useState } from 'react'
import {
	atom,
	Atom,
	Editor,
	pagePermissions,
	shapePermissions,
	TLComponents,
	Tldraw,
	TldrawUiButton,
	TLOnBeforeCommit,
	TLPermission,
	TLRecord,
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

const OLIVIA: DemoUser = { id: 'olivia', name: 'Olivia', color: '#e8590c' }
const MAX: DemoUser = { id: 'max', name: 'Max', color: '#1971c2' }
const GUEST: DemoUser = { id: 'guest-1', name: 'Guest', color: '#868e96' }

type Role = 'owner' | 'member' | 'guest-editor' | 'guest-viewer'
type LinkAccess = 'view' | 'edit' | 'off'

// [1]
const permissionsByRole: Record<Role, readonly TLPermission[]> = {
	owner: [...shapePermissions, ...pagePermissions],
	member: shapePermissions,
	'guest-editor': shapePermissions,
	'guest-viewer': [],
}

const ROLE_NAMES: Record<Role, string> = {
	owner: 'the owner',
	member: 'a member',
	'guest-editor': 'a guest who can edit',
	'guest-viewer': 'a guest who can view',
}

// [2]
function permissionFor(op: 'added' | 'updated' | 'removed', record: TLRecord): TLPermission | null {
	if (record.typeName === 'shape' || record.typeName === 'binding') {
		return op === 'added' ? 'create-shapes' : op === 'updated' ? 'edit-shapes' : 'delete-shapes'
	}
	if (record.typeName === 'page') {
		return op === 'added' ? 'create-page' : op === 'updated' ? 'edit-page' : 'delete-page'
	}
	return null
}

function checkRole(role: Role | null, { diff }: Parameters<TLOnBeforeCommit>[0]) {
	const changes = [
		...Object.values(diff.added).map((to) => ['added', to] as const),
		...Object.values(diff.updated).map(([, to]) => ['updated', to] as const),
		...Object.values(diff.removed).map((from) => ['removed', from] as const),
	]
	for (const [op, record] of changes) {
		const permission = permissionFor(op, record)
		if (!permission) continue
		if (!role) return { reason: 'You have no access to this file' }
		if (!permissionsByRole[role].includes(permission)) {
			return { reason: `As ${ROLE_NAMES[role]}, you cannot ${permission.replace('-', ' ')}` }
		}
	}
	return true
}

// [3]
const workspace = new Map<string, Role>([
	[OLIVIA.id, 'owner'],
	[MAX.id, 'member'],
])
const linkAccess = atom<LinkAccess>('link access', 'view')

function roleOf(userId: string | null): Role | null {
	if (!userId) return null
	const role = workspace.get(userId)
	if (role) return role
	const access = linkAccess.get()
	return access === 'off' ? null : access === 'edit' ? 'guest-editor' : 'guest-viewer'
}

const room = new LocalRoom({
	onBeforeCommit: (commit) => checkRole(roleOf(commit.userId), commit),
	canConnect: (userId) => roleOf(userId) !== null,
})

// [4]
function setLinkAccess(access: LinkAccess) {
	linkAccess.set(access)
	if (access === 'off') room.closeUser(GUEST.id, 'FORBIDDEN')
	else room.sendToUser(GUEST.id, { type: 'role', role: roleOf(GUEST.id) })
}

// [5]
function UserEditor({ user, controls }: { user: DemoUser; controls?: ReactNode }) {
	const [editor, setEditor] = useState<Editor | null>(null)
	const role = useMemo(() => atom<Role | null>('my role', roleOf(user.id)), [user.id])
	const onBeforeCommit = useMemo<TLOnBeforeCommit>(
		() => (commit) => checkRole(role.get(), commit),
		[role]
	)
	const store = useLocalSync({
		room,
		user,
		onBeforeCommit,
		onCustomMessageReceived: (message) => {
			if (message.type === 'role') role.set(message.role)
		},
	})
	const myRole = useValue(role)

	return (
		<UserColumn
			user={user}
			editor={editor}
			controls={
				<>
					{myRole && store.status !== 'error' && (
						<span className="permissions-hint">You are {ROLE_NAMES[myRole]}</span>
					)}
					{controls}
				</>
			}
		>
			{store.status === 'error' ? (
				<div className="permissions-message">This link no longer works.</div>
			) : (
				<Tldraw
					store={store}
					autoFocus={false}
					components={components}
					onMount={(editor) => {
						setEditor(editor)
						registerRoleChecks(editor, role)
					}}
				/>
			)}
		</UserColumn>
	)
}

function registerRoleChecks(editor: Editor, role: Atom<Role | null>) {
	for (const permission of [...shapePermissions, ...pagePermissions]) {
		editor.registerPermissionHandler(permission, () => {
			const current = role.get()
			if (current && permissionsByRole[current].includes(permission)) return true
			return { reason: current ? `You are ${ROLE_NAMES[current]}` : 'You have no access' }
		})
	}
}

function LinkPicker() {
	const access = useValue(linkAccess)
	const options: [LinkAccess, string][] = [
		['view', 'View'],
		['edit', 'Edit'],
		['off', 'Off'],
	]
	return (
		<>
			<span>Share link:</span>
			{options.map(([value, label]) => (
				<TldrawUiButton
					key={value}
					type="normal"
					isActive={access === value}
					onClick={() => setLinkAccess(value)}
				>
					{label}
				</TldrawUiButton>
			))}
		</>
	)
}

function GuestEditor() {
	const [visit, setVisit] = useState(0)
	return (
		<UserEditor
			key={visit}
			user={GUEST}
			controls={
				<TldrawUiButton type="normal" onClick={() => setVisit((v) => v + 1)}>
					Open the link again
				</TldrawUiButton>
			}
		/>
	)
}

const components: TLComponents = { TopPanel: RejectionToasts }

export default function WorkspaceRolesExample() {
	return (
		<div className="permissions-columns">
			<UserEditor user={OLIVIA} controls={<LinkPicker />} />
			<UserEditor user={MAX} />
			<GuestEditor />
		</div>
	)
}

/*
[1]
One table says which permissions each role has. A role is a list of SDK permissions, so the
permission handlers can read it as it is.

[2]
The diff check turns each change into a permission, and asks the table. It skips records that are
not shapes, bindings or pages, such as the user record that the editor writes for each user.

[3]
The server's view of who may do what. In your app, the workspace roles and the link are rows in your
database. A user who is not in the workspace is a guest, and gets what the link gives. With the link
off, a guest gets no role, and the room turns the guest away when the guest connects.

[4]
When the owner changes the link, the room tells the guest's open sessions their new role. When the
owner turns the link off, the room closes the guest's sessions with a fatal reason, so that the
client does not reconnect.

[5]
Each editor keeps its own copy of its role, so that the UI changes at once. The editor's diff check
and its permission handlers read that copy. The room's check reads the server's table, and its
answer is the one that counts.
*/
