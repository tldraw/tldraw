import { getFirstCharacter, TLUserId } from '@tldraw/editor'
import { usePeerDetails } from '../../hooks/usePeerDetails'

/** @public */
export interface TLUiPeopleMenuAvatarProps {
	userId: TLUserId
}

/** @public @react */
export function DefaultPeopleMenuAvatar({ userId }: TLUiPeopleMenuAvatarProps) {
	const presence = usePeerDetails(userId)

	if (!presence) return null
	return (
		<div
			className="tlui-people-menu__avatar"
			style={{
				backgroundColor: presence.color,
			}}
		>
			{getFirstCharacter(presence.userName ?? '')}
		</div>
	)
}
