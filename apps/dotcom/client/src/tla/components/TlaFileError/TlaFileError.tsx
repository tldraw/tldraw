import { TLRemoteSyncError, TLSyncErrorCloseEventReason } from '@tldraw/sync-core'
import { ReactElement, useEffect } from 'react'
import { downloadFile, F, TLStoreSnapshot, TldrawUiButton, useDialogs } from 'tldraw'
import { isCommentRecord, recoveryFile } from '../../../utils/recoveryFile'
import { useSetIsReady } from '../../hooks/useIsReady'
import { SubmitFeedbackDialog } from '../dialogs/SubmitFeedbackDialog'
import { TlaSignInDialog } from '../dialogs/TlaSignInDialog'
import styles from './TlaFileError.module.css'

function DefaultError() {
	const dialogs = useDialogs()
	return (
		<TlaFileErrorContent
			header={<F defaultMessage="Something went wrong" />}
			para1={<F defaultMessage="Please try refreshing the page." />}
			para2={
				<F
					defaultMessage="Still having trouble? <a>Report a problem</a>"
					values={{
						a: (chunks) => (
							<TldrawUiButton
								onClick={() => dialogs.addDialog({ component: SubmitFeedbackDialog })}
								type={'primary'}
								style={{ display: 'inline' }}
							>
								{chunks}
							</TldrawUiButton>
						),
					}}
				/>
			}
		/>
	)
}

export function TlaFileError({ error }: { error: unknown }) {
	const setIsReady = useSetIsReady()
	useEffect(() => {
		setIsReady()
	}, [setIsReady])

	if (!(error instanceof TLRemoteSyncError)) return <DefaultError />

	const snapshot = error.getRecoverySnapshot()
	if (snapshot) return <SyncRecoveryScreen snapshot={snapshot} />

	switch (error.reason) {
		case TLSyncErrorCloseEventReason.NOT_FOUND: {
			return (
				<TlaFileErrorContent
					header={<F defaultMessage="Not found" />}
					para1={<F defaultMessage="The file you are looking for does not exist." />}
				/>
			)
		}
		case TLSyncErrorCloseEventReason.NOT_AUTHENTICATED: {
			return <NotAuthenticatedError />
		}
		case TLSyncErrorCloseEventReason.FORBIDDEN: {
			return (
				<TlaFileErrorContent
					header={<F defaultMessage="Invite only" />}
					para1={<F defaultMessage="Contact the owner to request access." />}
				/>
			)
		}
		case TLSyncErrorCloseEventReason.RATE_LIMITED: {
			return (
				<TlaFileErrorContent
					header={<F defaultMessage="Rate limited" />}
					para1={<F defaultMessage="Too many requests. Please slow down." />}
				/>
			)
		}
		case TLSyncErrorCloseEventReason.ROOM_FULL: {
			return (
				<TlaFileErrorContent
					header={<F defaultMessage="Collaborator limit reached" />}
					para1={
						<F defaultMessage="This file has reached the maximum number of active collaborators." />
					}
				/>
			)
		}
		case TLSyncErrorCloseEventReason.CLIENT_TOO_OLD: {
			return (
				<TlaFileErrorContent
					header={<F defaultMessage="Please reload" />}
					para1={
						<F defaultMessage="A new version of tldraw is available. Please reload the page to continue." />
					}
				/>
			)
		}

		default:
			return <DefaultError />
	}
}

export function SyncRecoveryScreen({ snapshot }: { snapshot: TLStoreSnapshot }) {
	useEffect(() => {
		const warn = (e: BeforeUnloadEvent) => e.preventDefault()
		window.addEventListener('beforeunload', warn)
		return () => window.removeEventListener('beforeunload', warn)
	}, [])
	return (
		<TlaFileErrorContent
			header={<F defaultMessage="Sync paused in this tab" />}
			para1={
				<F defaultMessage="We can’t tell which edits were saved. Download your local drawing and any comments before you reload or close this tab." />
			}
			para2={
				<F defaultMessage="Open the download separately and copy any missing edits into the shared file. Linked images and videos still require access to the original files." />
			}
			cta={
				<>
					<button
						type="button"
						className={styles.link}
						onClick={() => downloadFile(recoveryFile(snapshot, 'drawing'))}
					>
						<F defaultMessage="Download local drawing (.tldr)" />
					</button>
					{Object.values(snapshot.store).some(isCommentRecord) && (
						<button
							type="button"
							className={styles.link}
							onClick={() => downloadFile(recoveryFile(snapshot, 'comments'))}
						>
							<F defaultMessage="Download comments separately (.json)" />
						</button>
					)}
				</>
			}
		/>
	)
}

function NotAuthenticatedError() {
	const dialogs = useDialogs()
	return (
		<TlaFileErrorContent
			header={<F defaultMessage="Sign in" />}
			para1={<F defaultMessage="You need to sign in to view this file." />}
			cta={
				<button
					type="button"
					className={styles.link}
					data-testid="tla-sign-in-button"
					onClick={() => dialogs.addDialog({ component: TlaSignInDialog })}
				>
					<F defaultMessage="Sign in" />
				</button>
			}
		/>
	)
}

function TlaFileErrorContent({
	header,
	para1,
	para2,
	cta,
}: {
	header: ReactElement
	para1: ReactElement
	para2?: ReactElement
	cta?: ReactElement
}) {
	return (
		<div className={styles.container} data-testid="tla-error">
			<div className={styles.content}>
				<h1>{header}</h1>
				<p>{para1}</p>
				{para2 ? <p>{para2}</p> : null}
			</div>
			{cta}
		</div>
	)
}
