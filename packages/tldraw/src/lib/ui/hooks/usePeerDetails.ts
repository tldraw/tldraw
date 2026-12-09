import { areObjectsShallowEqual, TLUserId, useComputed, useEditor, useValue } from '@tldraw/editor'

export function usePeerDetails(userId: TLUserId) {
	const editor = useEditor()
	const details = useComputed(
		'peer details',
		() => {
			const peer = editor.getCollaborators().find((candidate) => candidate.userId === userId)
			if (!peer) return null
			const { color, userName, followingUserId } = peer
			return { color, userName, followingUserId }
		},
		{ isEqual: (a, b) => a === b || (!!a && !!b && areObjectsShallowEqual(a, b)) },
		[editor, userId]
	)
	return useValue(details)
}
