import { useSync } from '@tldraw/sync'
import { ReactNode, useCallback, useEffect, useMemo } from 'react'
import {
	atom,
	Editor,
	inlineBase64AssetStore,
	TLOnBeforeCommit,
	TLSchema,
	UserRecordType,
	useEditor,
	useToasts,
} from 'tldraw'
import { LocalRoom } from './local-room'
import './permissions.css'

export interface DemoUser {
	id: string
	name: string
	color: string
}

/**
 * The store for one user's editor, synced through a {@link LocalRoom}. `onBeforeCommit` is the
 * editor's copy of the diff check: it rejects most changes at once, before they leave the client.
 */
export function useLocalSync({
	room,
	user,
	onBeforeCommit,
	onCustomMessageReceived,
	schema,
}: {
	room: LocalRoom
	user: DemoUser
	onBeforeCommit?: TLOnBeforeCommit
	onCustomMessageReceived?(message: any): void
	schema?: TLSchema
}) {
	// The signed-in user. The editor passes its id to `onBeforeCommit` as `userId`.
	const users = useMemo(
		() => ({
			currentUser: atom(
				'current user',
				UserRecordType.create({
					id: UserRecordType.createId(user.id),
					name: user.name,
					color: user.color,
				})
			),
		}),
		[user.id, user.name, user.color]
	)
	// Stable, because `useSync` reconnects when `connect` changes
	const connect = useCallback(() => room.connect(user.id), [room, user.id])
	return useSync({
		connect,
		assets: inlineBase64AssetStore,
		users,
		onBeforeCommit,
		onCustomMessageReceived,
		...(schema ? { schema } : {}),
	})
}

// Several editors on one page: only the one that you last clicked gets keyboard shortcuts.
let focusedEditor: Editor | null = null
export function focusEditor(editor: Editor | null) {
	if (editor && focusedEditor !== editor) {
		focusedEditor?.blur()
		editor.focus()
		focusedEditor = editor
	}
}

/** One user's column: a header with the user's name and controls, and the editor below it. */
export function UserColumn({
	user,
	editor,
	controls,
	children,
}: {
	user: DemoUser
	editor: Editor | null
	controls?: ReactNode
	children: ReactNode
}) {
	return (
		<div className="permissions-column" onPointerDownCapture={() => focusEditor(editor)}>
			<div className="permissions-header">
				<span className="permissions-user" style={{ borderColor: user.color }}>
					{user.name}
				</span>
				{controls}
			</div>
			<div className="permissions-editor">{children}</div>
		</div>
	)
}

/** Renders nothing. It shows each rejection's reason as a toast. Put it in any UI slot. */
export function RejectionToasts() {
	const editor = useEditor()
	const { addToast } = useToasts()
	useEffect(() => {
		function onRejected({ reason, source }: { reason: string; source: 'local' | 'server' }) {
			// One toast per reason, because a drag can send many rejected pushes
			addToast({
				id: `rejection:${source}:${reason}`,
				title: reason,
				description: source === 'server' ? 'Rejected by the server' : undefined,
				severity: 'warning',
			})
		}
		editor.on('commit-rejected', onRejected)
		return () => {
			editor.off('commit-rejected', onRejected)
		}
	}, [editor, addToast])
	return null
}
