import { TLUserId, useEditor, useValue } from '@tldraw/editor'
import { usePeerDetails } from '../hooks/usePeerDetails'

/** @public @react */
export function DefaultFollowingIndicator() {
	const editor = useEditor()
	const followingUserId = useValue('follow', () => editor.getInstanceState().followingUserId, [
		editor,
	])
	if (!followingUserId) return null
	return <FollowingIndicatorInner userId={followingUserId} />
}

function FollowingIndicatorInner({ userId }: { userId: TLUserId }) {
	const presence = usePeerDetails(userId)
	if (!presence) return null
	return <div className="tlui-following-indicator" style={{ borderColor: presence.color }} />
}
