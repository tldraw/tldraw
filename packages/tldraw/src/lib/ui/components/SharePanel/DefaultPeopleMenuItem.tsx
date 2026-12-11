import { defineMessages, TLUserId, useEditor, useValue } from '@tldraw/editor'
import { memo, useCallback } from 'react'
import { useUiEvents } from '../../context/events'
import { usePeerDetails } from '../../hooks/usePeerDetails'
import { useTranslation } from '../../hooks/useTranslation/useTranslation'
import { TldrawUiButton } from '../primitives/Button/TldrawUiButton'
import { TldrawUiButtonIcon } from '../primitives/Button/TldrawUiButtonIcon'
import { TldrawUiIcon } from '../primitives/TldrawUiIcon'

const messages = defineMessages({
	peopleMenuAnonymousUser: { id: 'people-menu.anonymous-user', defaultMessage: 'New user' },
	peopleMenuAvatarColor: { id: 'people-menu.avatar-color', defaultMessage: 'Avatar color' },
	peopleMenuFollow: { id: 'people-menu.follow', defaultMessage: 'Follow' },
	peopleMenuFollowing: { id: 'people-menu.following', defaultMessage: 'Following' },
	peopleMenuLeading: { id: 'people-menu.leading', defaultMessage: 'Following you' },
})

/** @public */
export interface TLUiPeopleMenuItemProps {
	userId: TLUserId
}

/** @public @react */
export const DefaultPeopleMenuItem = memo<TLUiPeopleMenuItemProps>(function DefaultPeopleMenuItem({
	userId,
}) {
	const editor = useEditor()
	const msg = useTranslation()
	const trackEvent = useUiEvents()

	const presence = usePeerDetails(userId)

	const handleFollowClick = useCallback(() => {
		if (editor.getInstanceState().followingUserId === userId) {
			editor.stopFollowingUser()
			trackEvent('stop-following', { source: 'people-menu' })
		} else {
			editor.startFollowingUser(userId)
			trackEvent('start-following', { source: 'people-menu' })
		}
	}, [editor, userId, trackEvent])

	const currentUserId = useValue('currentUserId', () => editor.user.getRecordId(), [editor])
	const theyAreFollowingYou = presence?.followingUserId === currentUserId
	const youAreFollowingThem = useValue(
		'youAreFollowingThem',
		() => editor.getInstanceState().followingUserId === userId,
		[editor, userId]
	)

	if (!presence) return null

	return (
		<div
			className="tlui-people-menu__item"
			data-follow={youAreFollowingThem || theyAreFollowingYou}
		>
			<TldrawUiButton
				type="menu"
				className="tlui-people-menu__item__button"
				onClick={() => editor.zoomToUser(userId)}
				onDoubleClick={handleFollowClick}
			>
				<TldrawUiIcon
					label={msg(messages.peopleMenuAvatarColor)}
					icon="color"
					color={presence.color}
				/>
				<div className="tlui-people-menu__name">
					{presence.userName?.trim() || msg(messages.peopleMenuAnonymousUser)}
				</div>
			</TldrawUiButton>
			<TldrawUiButton
				type="icon"
				className="tlui-people-menu__item__follow"
				title={
					theyAreFollowingYou
						? msg(messages.peopleMenuLeading)
						: youAreFollowingThem
							? msg(messages.peopleMenuFollowing)
							: msg(messages.peopleMenuFollow)
				}
				onClick={handleFollowClick}
				disabled={theyAreFollowingYou}
			>
				<TldrawUiButtonIcon
					icon={theyAreFollowingYou ? 'leading' : youAreFollowingThem ? 'following' : 'follow'}
				/>
			</TldrawUiButton>
		</div>
	)
})
