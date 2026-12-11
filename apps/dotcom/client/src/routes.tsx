/* oxlint-disable react/only-export-components -- the router root; any edit here reloads the page regardless */
import type { TLSyncErrorCloseEventReason } from '@tldraw/sync-core'
import { ReactNode, Suspense, lazy, useEffect } from 'react'
import { Helmet } from 'react-helmet-async'
import { Outlet, Route, createRoutesFromElements, redirect, useRouteError } from 'react-router-dom'
import { ErrorPage } from './components/ErrorPage/ErrorPage'
import { NotFound } from './pages/not-found'
import { ROUTES, routes, TlaRouteHandle } from './routeDefs'
import { TlaNotFoundError } from './tla/utils/notFoundError'
import { captureRouteError, isRemoteSyncError } from './utils/routeErrors'

const LoginRedirectPage = lazy(() => import('./components/LoginRedirectPage/LoginRedirectPage'))

interface CreateAppRouterOptions {
	includeDevRoutes?: boolean
}

function getDefaultIncludeDevRoutes() {
	// @ts-ignore this is provided by Vite
	if (import.meta.env.DEV) return true
	// Also include them on PR preview deploys (pr-<N>-preview-deploy.tldraw.com) so
	// the /dev/components gallery is shareable, without exposing it in production.
	return typeof window !== 'undefined' && window.location.hostname.includes('preview-deploy')
}

export function createAppRouter({
	includeDevRoutes = getDefaultIncludeDevRoutes(),
}: CreateAppRouterOptions = {}) {
	return createRoutesFromElements(
		<Route
			ErrorBoundary={() => {
				const error = useRouteError()
				useEffect(() => {
					captureRouteError(error)
				}, [error])

				let header = 'Something went wrong'
				let para1 =
					'Please try refreshing the page. Still having trouble? Let us know at hello@tldraw.com.'
				let cta: ReactNode = undefined
				if (isRemoteSyncError(error)) {
					switch (error.reason as TLSyncErrorCloseEventReason) {
						case 'NOT_FOUND': {
							header = 'Not found'
							para1 = 'The file you are looking for does not exist.'
							break
						}
						case 'NOT_AUTHENTICATED': {
							return (
								<Suspense>
									<LoginRedirectPage />
								</Suspense>
							)
						}
						case 'FORBIDDEN': {
							header = 'Invite only'
							para1 = `You don't have permission to view this room.`
							break
						}
						case 'RATE_LIMITED': {
							header = 'Rate limited'
							para1 = `Please slow down.`
							break
						}
						case 'ROOM_FULL': {
							header = 'Collaborator limit reached'
							para1 = 'This file has reached the maximum number of active collaborators.'
							break
						}
						case 'CLIENT_TOO_OLD': {
							header = 'Please reload'
							para1 = 'A new version of tldraw is available. Please reload the page to continue.'
							cta = (
								<button type="button" onClick={() => window.location.reload()}>
									Reload
								</button>
							)
							break
						}
						case 'SERVER_TOO_OLD': {
							para1 =
								'The multiplayer server is out of date. Please reload the page. If the problem persists, let us know at hello@tldraw.com.'
							break
						}
						case 'INVALID_RECORD': {
							para1 =
								'Your changes were rejected by the server. Please reload the page. If the problem persists, let us know at hello@tldraw.com.'
							break
						}
					}
				}
				if (error instanceof TlaNotFoundError) {
					return <NotFound />
				}

				return (
					<ErrorPage
						messages={{
							header,
							para1,
						}}
						cta={cta}
					/>
				)
			}}
		>
			{includeDevRoutes && (
				<>
					<Route
						path="/dev/reset-local-state"
						lazy={() => import('./pages/dev-reset-local-state')}
					/>
					<Route
						path="/dev/browser-run-thumbnail"
						lazy={() => import('./pages/dev-browser-run-thumbnail')}
					/>
					<Route path="/dev/components/buttons" lazy={() => import('./pages/dev-buttons')} />
					<Route path="/dev/components/inputs" lazy={() => import('./pages/dev-inputs')} />
					<Route path="/dev/components/typography" lazy={() => import('./pages/dev-typography')} />
					<Route path="/dev/components/dialogs" lazy={() => import('./pages/dev-dialogs')} />
					<Route path="/dev/components/menus" lazy={() => import('./pages/dev-menus')} />
					<Route path="/dev/components/icons" lazy={() => import('./pages/dev-icons')} />
					<Route path="/dev/components/links" lazy={() => import('./pages/dev-links')} />
					<Route path="/dev/components/overlays" lazy={() => import('./pages/dev-overlays')} />
					<Route
						path="/dev/components/form-controls"
						lazy={() => import('./pages/dev-form-controls')}
					/>
					<Route path="/dev/components/presence" lazy={() => import('./pages/dev-presence')} />
					<Route path="/dev/components/logo" lazy={() => import('./pages/dev-logo')} />
					<Route path="/dev/components/states" lazy={() => import('./pages/dev-states')} />
					<Route path="/dev/components/empty" lazy={() => import('./pages/dev-empty')} />
					<Route path="/dev/components/tiles" lazy={() => import('./pages/dev-tiles')} />
					<Route path="/dev/components/cards" lazy={() => import('./pages/dev-cards')} />
					<Route path="/dev/components/panels" lazy={() => import('./pages/dev-panels')} />
					<Route path="/dev/components/rows" lazy={() => import('./pages/dev-rows')} />
					<Route path="/dev/components/avatars" lazy={() => import('./pages/dev-avatars')} />
					<Route path="/dev/components/sidebar" lazy={() => import('./pages/dev-sidebar')} />
					<Route path="/dev/components/editor" lazy={() => import('./pages/dev-editor')} />
					<Route path="/dev/components/timestamps" lazy={() => import('./pages/dev-timestamps')} />
					<Route path="/dev/components/identity" lazy={() => import('./pages/dev-identity')} />
					<Route path="/dev/components/z-index" lazy={() => import('./pages/dev-zindex')} />
					<Route path="/dev/components/shadows" lazy={() => import('./pages/dev-shadows')} />
					<Route path="/dev/components/colors" lazy={() => import('./pages/dev-colors')} />
					<Route path="/dev/components/spacing" lazy={() => import('./pages/dev-spacing')} />
					<Route path="/dev/components/motion" lazy={() => import('./pages/dev-motion')} />
					<Route
						path="/dev/components/breakpoints"
						lazy={() => import('./pages/dev-breakpoints')}
					/>
					<Route path="/dev/components/toolbars" lazy={() => import('./pages/dev-toolbars')} />
					<Route
						path="/dev/components/style-panel"
						lazy={() => import('./pages/dev-style-panel')}
					/>
					<Route path="/dev/components/kbd" lazy={() => import('./pages/dev-kbd')} />
					<Route path="/dev/components/dividers" lazy={() => import('./pages/dev-dividers')} />
				</>
			)}
			<Route path={ROUTES.perf} lazy={() => import('./perf/PerformancePage')} />
			<Route lazy={() => import('./tla/providers/TlaRootProviders')}>
				<Route
					path={ROUTES.tlaRoot}
					lazy={() => import('./tla/pages/local')}
					handle={{ rendersWhileAppLoads: true } satisfies TlaRouteHandle}
				/>
				<Route element={<NoIndex />}>
					<Route path={ROUTES.tlaNew} lazy={() => import('./pages/tla-new')} />
					<Route path={ROUTES.tlaOptIn} loader={() => redirect(routes.tlaRoot())} />
					<Route path={ROUTES.tlaLocalFile} lazy={() => import('./tla/pages/local-file')} />
					<Route
						path={ROUTES.tlaLocalFileIndex}
						lazy={() => import('./tla/pages/local-file-index')}
					/>
					{/* File view */}
					<Route
						path={ROUTES.tlaFile}
						lazy={() => import('./tla/pages/file')}
						handle={{ rendersWhileAppLoads: true } satisfies TlaRouteHandle}
					/>
					<Route path={ROUTES.tlaFileHistory} lazy={() => import('./tla/pages/file-history')} />
					<Route
						path={ROUTES.tlaFileHistorySnapshot}
						lazy={() => import('./tla/pages/file-history-snapshot')}
					/>
					<Route lazy={() => import('./tla/providers/RequireTldrawStaff')}>
						<Route
							path={ROUTES.tlaLegacyRoomHistory}
							lazy={() => import('./tla/pages/legacy-history')}
						/>
						<Route
							path={ROUTES.tlaLegacyRoomHistorySnapshot}
							lazy={() => import('./tla/pages/legacy-history-snapshot')}
						/>
					</Route>

					<Route path={ROUTES.tlaPublish} lazy={() => import('./tla/pages/publish')} />
					<Route path={ROUTES.tlaImport} lazy={() => import('./tla/pages/import')} />
					<Route
						path={ROUTES.tlaSignIn}
						lazy={() => import('./tla/pages/sign-in')}
						handle={{ rendersWhileAppLoads: true } satisfies TlaRouteHandle}
					/>
					<Route path={ROUTES.tlaInvite} lazy={() => import('./tla/pages/invite')} />
					{/* Legacy room */}
					<Route path={ROUTES.tlaLegacyRoom} lazy={() => import('./tla/pages/legacy-room')} />
					{/* Legacy readonly */}
					<Route
						path={ROUTES.tlaLegacyReadonly}
						lazy={() => import('./tla/pages/legacy-readonly')}
					/>
					<Route
						path={ROUTES.tlaLegacyReadonlyOld}
						lazy={() => import('./tla/pages/legacy-readonly-old')}
					/>
					{/* Legacy snapshot */}
					<Route
						path={ROUTES.tlaLegacySnapshot}
						lazy={() => import('./tla/pages/legacy-snapshot')}
					/>
					{/* Views that require login */}
					<Route lazy={() => import('./tla/providers/RequireSignedInUser')}></Route>
					{/* Two explicit routes, not one optional segment: the Vercel rewrite derived from
					    a trailing optional param drops the optionality and 404s bare /admin */}
					<Route path="/admin" lazy={() => import('./pages/admin')} />
					<Route path="/admin/:section" lazy={() => import('./pages/admin')} />
					<Route path="/admin/:section/:fileId" lazy={() => import('./pages/admin')} />
				</Route>
			</Route>
			<Route path={ROUTES.tlaSsoCallback} lazy={() => import('./tla/pages/sso-callback')} />
			<Route path={ROUTES.tlaOAuthConsent} lazy={() => import('./tla/pages/oauth-consent')} />
			<Route path="/__debug-tail" lazy={() => import('./tla/pages/worker-debug-tail')} />
			<Route path="*" lazy={() => import('./pages/not-found')} />
		</Route>
	)
}

export const router = createAppRouter()

function NoIndex() {
	return (
		<>
			<Helmet>
				<meta name="robots" content="noindex, noimageindex, nofollow" />
			</Helmet>
			<Outlet />
		</>
	)
}
