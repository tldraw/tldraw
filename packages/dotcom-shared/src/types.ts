import type { BoxModel, VecModel } from '@tldraw/tlschema'
import { stringEnum } from '@tldraw/utils'
import type { SerializedSchema, SerializedStore, TLRecord } from 'tldraw'
import type { McpPageRead, PageSelector } from './mcpPageRead'
import { TlaEffectOutbox, TlaFile, TlaUser } from './tlaSchema'

export interface Snapshot {
	schema: SerializedSchema
	snapshot: SerializedStore<TLRecord>
}

export interface CreateRoomRequestBody {
	origin: string
	snapshot: Snapshot
}

export interface GetReadonlySlugResponseBody {
	slug: string
	isLegacy: boolean
}

export interface HistoryResponseBody {
	timestamps: string[]
	hasMore: boolean
}

/* ----------------------- App ---------------------- */

export interface CreateFilesRequestBody {
	origin: string
	snapshots: Snapshot[]
}

export type CreateFilesResponseBody =
	| {
			error: false
			slugs: string[]
	  }
	| TlaApiErrorResponseBody

/**
 * Error codes the app's HTTP routes return instead of prose, so the client can show the failure in
 * the user's language. Same idea as {@link ZErrorCode} for Zero mutation rejections.
 */
export const TlaApiErrorCode = stringEnum(
	'bad_request',
	'unauthorized',
	'invite_not_found',
	'user_not_found',
	'internal_error'
)
export type TlaApiErrorCode = keyof typeof TlaApiErrorCode

export interface TlaApiErrorResponseBody {
	error: true
	code: TlaApiErrorCode
}

export type GetInviteInfoResponseBody =
	| {
			error: false
			workspaceId: string
			workspaceName: string
			isValid: true
			inviteSecret: string
	  }
	| TlaApiErrorResponseBody

export type AcceptInviteResponseBody =
	| {
			error: false
			workspaceId: string
			workspaceName: string
			success: true
	  }
	| {
			error: false
			workspaceId: string
			workspaceName: string
			alreadyMember: true
	  }
	| TlaApiErrorResponseBody

/**
 * The most pages the board-info tool will enumerate for a board. Bounds the page list the MCP
 * server returns and the valid page-ordinal range for screenshots.
 */
export const MAX_THUMBNAIL_PAGES = 40

// Thumbnail output dimensions, shared by the worker (cache keys, render tokens) and the client
// render page (page sizing, clamping) so both sides agree on the size and bounds.
export const DEFAULT_THUMBNAIL_WIDTH = 1200
export const DEFAULT_THUMBNAIL_HEIGHT = 630
export const MIN_THUMBNAIL_DIMENSION = 200
export const MAX_THUMBNAIL_DIMENSION = 1600

// Browser Run screenshot deadlines, shared so the worker and the client render page stay in sync.
// The worker's screenshot waits THUMBNAIL_RENDER_TIMEOUT_MS after navigation for the render page to
// set `data-thumbnail-ready`. That whole window is the render page's budget; it must spend most of
// it on the export itself (editor.toImage + base64 + paint), so it caps only the pre-export settle
// wait (fonts/asset warmup) at the much smaller THUMBNAIL_SETTLE_TIMEOUT_MS. Keeping the two derived
// from one place stops them drifting into a state where settle can starve the export of the window.
export const THUMBNAIL_RENDER_TIMEOUT_MS = 45_000
export const THUMBNAIL_SETTLE_TIMEOUT_MS = 10_000

export interface ThumbnailRenderParams {
	/**
	 * `content` fits the page's content to the requested output size. When omitted, the render page
	 * sets the x/y/z viewport below directly. Every surface mints `content` today; the viewport path
	 * is kept because the render page and the worker deploy separately (see ThumbnailRenderJob).
	 */
	camera?: 'content'
	/** The TLPageId of the single page to render. When omitted, the page the snapshot opens to. */
	pageId?: string
	/**
	 * Restricts the export to these shapes: the camera fits their common bounds and only they are
	 * drawn, so neighbouring shapes never leak into the frame. When omitted the whole page renders.
	 */
	shapeIds?: string[]
	/**
	 * `live` means: prune the page to `shapeIds`, settle and fit as normal, then signal ready
	 * without running `editor.toImage` — the screenshotting browser rasterizes the live canvas
	 * instead of the page rasterizing itself. Skips the export phase (the expensive part on heavy
	 * boards) at the cost of the export path's pixel-exact sizing, so only agent-facing surfaces
	 * opt in. Absent means export as always.
	 */
	capture?: 'live'
	/** `measure` means: skip the export, POST the page's measured geometry back, then signal ready. */
	mode?: 'screenshot' | 'measure'
	x: number
	y: number
	z: number
	width: number
	height: number
	theme: 'light' | 'dark'
}

/**
 * An arrow as drawn, in page space. Only an editor can say: a bound arrow's record stores a
 * placeholder stub, and its real ends depend on the geometry of the shapes it is bound to.
 */
export interface MeasuredArrow {
	start: VecModel
	end: VecModel
}

/**
 * A shape's own unrotated size as the editor draws it. The record cannot say: a text's height comes
 * from laying out its text, and a group or a freehand stroke has no size of its own.
 */
export type MeasuredDimensions = Pick<BoxModel, 'w' | 'h'>

/**
 * What the editor reports for one shape: its page-space box, the plain text its ShapeUtil says it
 * holds, for an arrow where it is drawn, and for some shapes their own size. All are things only an
 * editor can answer — sizing needs font metrics, getText is shape behaviour rather than something
 * readable off the record, and a bound arrow's ends depend on the geometry of the shapes it is bound
 * to.
 */
export interface ThumbnailShapeMeasurement {
	x: number
	y: number
	w: number
	h: number
	/** `ShapeUtil.getText(shape)`, absent when the shape has no text. */
	text?: string
	/** An arrow's drawn ends, in page space. */
	arrow?: MeasuredArrow
	/** A text, group, draw or highlight shape's own unrotated size as drawn, unlike the page box. */
	dimensions?: MeasuredDimensions
}

/**
 * The sync socket query param a client sets to say it can answer `mcp_tab_render` jobs. Honoured only
 * on a website session: an agent joining on an OAuth token could never answer honestly, and could use
 * a job to put a forged answer in front of another of the same user's agents.
 */
export const TAB_RENDER_PARAM = 'tabRender'

/**
 * The close code a tab's sync socket uses when the browser is about to freeze the tab. A frozen tab
 * can't answer jobs, so it leaves rather than letting them time out, and the room remembers why, so an
 * agent can be told the tab was suspended rather than that the board isn't open. It reconnects when
 * the browser resumes it.
 */
export const TAB_FROZEN_CLOSE_CODE = 4090

export interface TabRenderScreenshotRequest {
	mode: 'screenshot'
	pageId: string
	shapeIds: string[]
	theme: 'light' | 'dark'
	width: number
	height: number
}

/**
 * Reads a page for get_page_info, get_cluster_info and get_cluster_screenshot: resolves `page`,
 * measures and clusters it, and keeps full records only for `clusterIds`.
 */
export interface TabRenderReadRequest {
	mode: 'read'
	page: PageSelector
	clusterIds: string[]
}

/** What an MCP tool asks the caller's open tab to work out. Tabs are the only way these get done. */
export interface TabRenderApplyOpsRequest {
	mode: 'apply_ops'
	/** Validated by the tab, which owns the op vocabulary. */
	ops: unknown[]
	/** Which page the agent means. Absent means whichever page the tab is on. */
	page?: { kind: 'ordinal'; ordinal: number } | { kind: 'id'; id: string }
	/**
	 * `userId` comes from the verified token, never from the agent. No `runId` scopes `{ created }`
	 * refs to this batch. `batchKey` is the agent's name for the batch: the file object runs a keyed
	 * batch at most once, and the tab records the key at `getBatchKeyMetaEntry` in the same commit.
	 */
	attribution: { userId: string; runId?: string; batchKey?: string }
	/**
	 * The stored content of each library item the ops insert, by item id. Loaded by the worker after
	 * checking the caller can read the item, never taken from the agent.
	 */
	libraryItems?: Record<string, unknown>
}

/**
 * Exports shapes on the tab's current page as a library item: the content a library stores and a
 * thumbnail in each colour mode, drawn as the libraries panel draws them. Saving is the worker's.
 */
export interface TabRenderLibraryExportRequest {
	mode: 'library_export'
	shapeIds: string[]
}

const BATCH_KEY_META_PREFIX = 'agentBatchKey:'

/**
 * The `document.meta` entry a tab writes with a keyed batch, which tells the file object the batch
 * reached the server. Per user, since agents pick their own keys; JSON, so a ':' in either part can't
 * make two pairs collide.
 */
export function getBatchKeyMetaEntry(userId: string, batchKey: string) {
	return BATCH_KEY_META_PREFIX + JSON.stringify([userId, batchKey])
}

/** What an MCP tool asks the caller's open tab to do. Tabs are the only way these get done. */
export type TabRenderRequest =
	| TabRenderReadRequest
	| TabRenderScreenshotRequest
	| TabRenderApplyOpsRequest
	| TabRenderLibraryExportRequest
	| { mode: 'user_state' }

/**
 * Sent only to sessions that set TAB_RENDER_PARAM. `jobId` is the capability to answer: it goes to
 * this one session and nowhere else, and it is all the reply route checks.
 */
export interface TabRenderServerEvent {
	type: 'mcp_tab_render'
	jobId: string
	request: TabRenderRequest
	/** Whether a hidden tab may take the job: the `mcp_hidden_tab` kill switch. Absent means no. */
	hiddenTab?: boolean
}

/**
 * How many shapes with text one tab screenshot draws, counting a shape without text as
 * `1 / TAB_RENDER_TEXTLESS_SHAPES_PER_TEXT_SHAPE` of one. Past it the tab declines with
 * `too_many_shapes`; tabRender.ts in the client says where the numbers come from.
 */
export const TAB_RENDER_MAX_EXPORT_TEXT_SHAPES = 200
export const TAB_RENDER_TEXTLESS_SHAPES_PER_TEXT_SHAPE = 50

export const TAB_RENDER_DECLINE_REASONS = [
	'editor_not_ready',
	'page_missing',
	/** A screenshot of a page the tab isn't showing: the export only draws the current page. */
	'page_not_current',
	'shapes_missing',
	'too_many_shapes',
	/** Mid-drag, or queued behind other exports for too long. */
	'busy',
	/** The export gave up waiting for its shapes, so its picture can't be trusted. */
	'export_timed_out',
	/** The batch failed validation and nothing was applied. `detail` says why. */
	'invalid_ops',
	'read_only',
	/** A batch for a tab the user isn't looking at, which they could neither watch nor undo. */
	'tab_hidden',
	/** Something threw while a batch was applying, so some of it may have landed. */
	'apply_failed',
	/**
	 * The batch applied in the tab but the server didn't confirm it: it timed out, the connection
	 * dropped, or the server discarded it. A push isn't cancelled, so after a timeout or a drop it may
	 * still land.
	 */
	'unconfirmed',
	/** A resend of a keyed batch the server has, so nothing was done. */
	'already_applied',
	/**
	 * From the file object: a resend of a keyed batch whose only attempt isn't on the server yet. Its
	 * tab may still push it, so it isn't run again.
	 */
	'batch_unresolved',
	/** From the file object: a batch key already used for different ops. */
	'batch_key_reused',
	'failed',
] as const
export type TabRenderDeclineReason = (typeof TAB_RENDER_DECLINE_REASONS)[number]

/** What a tab POSTs back for a job. Anything but `accepted` ends that tab's part in it. */
export type TabRenderReply =
	| { status: 'accepted' }
	| { status: 'declined'; reason: TabRenderDeclineReason; detail?: string }
	| { status: 'page_read'; read: McpPageRead }
	| { status: 'page_not_found'; reason: 'no_pages' | 'page_out_of_range'; pageCount: number }
	| { status: 'captured'; base64: string }
	| { status: 'applied'; pageId: string; pageName: string; result: Record<string, unknown> }
	/** `content` is checked by the worker as it checks any item's; the thumbnails are base64 PNG. */
	| { status: 'library_exported'; content: unknown; thumbnail: { light: string; dark: string } }
	| {
			status: 'user_state'
			pageId: string
			pageName: string
			selectedShapeIds: string[]
			viewport: { x: number; y: number; w: number; h: number }
	  }

/**
 * The render page's phase timings, POSTed to the result route as a fire-and-forget beacon once the
 * page is ready. All values are `performance.now()` stamps (ms since navigation start), so the
 * deltas between them are the phase costs a worker-side clock cannot see: script boot, snapshot
 * fetch, editor mount, the settle wait, and the export itself (on a `live` capture there is no
 * export, and `exportedAt` is the ready stamp).
 */
export interface ThumbnailRenderTimingsRequestBody {
	token: string
	/**
	 * How the page got its records: `push` read them off the injected global, `fetch` asked the
	 * snapshot route. The worker can only say what it sent; this is what the page actually used.
	 * Optional because a page from before this field existed sends none.
	 */
	acquiredBy?: 'push' | 'fetch'
	timings: {
		bootAt: number
		dataAt: number
		mountAt: number
		settledAt: number
		exportedAt: number
	}
}

/** The last render page phase that completed before a failure, in the order the page runs them. */
export const THUMBNAIL_RENDER_PHASES = ['boot', 'data', 'mount', 'settle'] as const
export type ThumbnailRenderPhase = (typeof THUMBNAIL_RENDER_PHASES)[number]

// Both ends cap the message: the page so a huge one never leaves the browser, the worker because
// the beacon is signed but its body is still caller-shaped.
export const THUMBNAIL_RENDER_ERROR_MAX_LENGTH = 500

/**
 * The render page's failure beacon, POSTed to the result route when the page marks
 * `data-thumbnail-error`. Browser Run only tells the worker that the capture element was missing;
 * this is the page's own reason, and how far it got.
 */
export interface ThumbnailRenderErrorRequestBody {
	token: string
	error: {
		message: string
		phase: ThumbnailRenderPhase
	}
}

export type ThumbnailSnapshotResponseBody =
	| {
			error: false
			records: TLRecord[]
			schema: SerializedSchema
			renderParams: ThumbnailRenderParams
	  }
	| {
			error: true
			message: string
	  }

export const ZErrorCode = stringEnum(
	'publish_failed',
	'unpublish_failed',
	'republish_failed',
	'unknown_error',
	'offline_error',
	'client_too_old',
	'forbidden',
	'bad_request',
	'rate_limit_exceeded',
	'max_workspaces_reached',
	'max_files_reached',
	'max_libraries_reached',
	'max_library_items_reached'
)
export type ZErrorCode = keyof typeof ZErrorCode

export const UserPreferencesKeys = [
	'locale',
	'animationSpeed',
	'areKeyboardShortcutsEnabled',
	'edgeScrollSpeed',
	'colorScheme',
	'isSnapMode',
	'isWrapMode',
	'isDynamicSizeMode',
	'isPasteAtCursorMode',
	'enhancedA11yMode',
	'inputMode',
	'isZoomDirectionInverted',
	'showTooltips',
	'name',
	'color',
] as const satisfies Array<keyof TlaUser>

export interface SubmitFeedbackRequestBody {
	description: string
	allowContact: boolean
	url: string
}

export const MAX_PROBLEM_DESCRIPTION_LENGTH = 2000

export const CONNECT_STEPS = [
	'route',
	'do_init',
	'auth',
	'file_record',
	'rate_limit',
	'boot',
	'get_room',
	'client_connect',
	'handshake',
] as const
export type ConnectStep = (typeof CONNECT_STEPS)[number]

export type TLCustomServerEvent =
	| { type: 'persistence_good' }
	| { type: 'persistence_bad' }
	// Sent once to a session that connected with a `loadId`, feeding the client's first_load and
	// file_load reports. `d_*`/`t_*` are ms; boot fields only when this connect booted the room.
	| ({
			type: 'first_load_server'
			loadId: string
			cold: boolean
			edge_colo?: string
			do_colo?: string
			pg_via?: string
			connect_bytes?: number
			boot_r2_ms?: number
			boot_comments_ms?: number
	  } & { [K in `d_${ConnectStep}` | `t_${ConnectStep}`]?: number })
	| TabRenderServerEvent

/* ----------------------- Feature Flags ---------------------- */

export const FEATURE_FLAG_KEYS = [
	'rum_enabled',
	'load_rum',
	'libraries',
	'thumbnail_render_worker',
	'libraries_anonymous',
	'headless_shadow',
	'ui_v3',
	'mcp_hidden_tab',
] as const
export type FeatureFlagKey = (typeof FEATURE_FLAG_KEYS)[number]

export type FeatureFlagValue = BooleanFeatureFlag | PercentageFeatureFlag | AllowlistFeatureFlag

export interface BooleanFeatureFlag {
	type: 'boolean'
	enabled: boolean
	description: string
}

export interface PercentageFeatureFlag {
	type: 'percentage'
	/** 0–100. Server evaluates per-user: enabled when hash(userId+flag) < percentage. */
	percentage: number
	/** Master toggle — when false, disabled for all users regardless of percentage. */
	enabled: boolean
	description: string
}

/**
 * Names the users a flag is on for, one person at a time.
 *
 * Distinct from a percentage rollout, which cannot express this: a percentage buckets users by
 * `hash(userId + flagName)`, so it yields *a* subset of the requested size but never *the* subset
 * someone picked. A hand-chosen group — a friends-and-family rollout, a set of design partners —
 * needs the people themselves.
 *
 * Matching is on `userId`, never on email. `evaluateFlagForUser` already takes a userId and every
 * caller has one, whereas matching on email would mean a user lookup per evaluation. Admins enter
 * emails anyway — ids are opaque — so the admin save resolves each address to a user id up front,
 * and the email rides along in the entry purely so the admin panel can show a readable list.
 */
export interface AllowlistFeatureFlag {
	type: 'allowlist'
	// No master toggle, unlike the other two. An empty list already admits nobody, so a separate
	// "off" would only be a second way to say the same thing.
	/** The users the flag is on for. Anyone not named here evaluates false. */
	users: AllowlistEntry[]
	/**
	 * Skips the list and admits everybody.
	 *
	 * Optional because stored values predate it, and absent reads as false: a KV value written before
	 * this existed must not start admitting everyone when the code that reads it is deployed.
	 */
	allowEveryone?: boolean
	/**
	 * 0–100. Also admits everyone else whose `hash(userId + flagName)` falls below it, the same
	 * bucketing a percentage flag uses, so a hand-picked group can be ramped out to all users.
	 *
	 * Optional because stored values predate it, and absent reads as 0.
	 */
	percentage?: number
	description: string
}

/** One person on an allowlist flag. Matched by id; the email is only a label. */
export interface AllowlistEntry {
	userId: string
	email: string
	/**
	 * Set by the admin GET only, on an entry whose `userId` no longer resolves to an account — a
	 * deleted user, or an id that was never one. Never stored: matching is by id and an unresolvable
	 * id matches nobody, so this exists purely so the panel can show a dead grant as dead rather than
	 * as an ordinary line the admin would then fail to re-save.
	 */
	missing?: boolean
}

/**
 * How many people one allowlist may name. A hand-maintained list of design partners is tens of
 * people; a save an order of magnitude past that is a mistake — a pasted address book, a script gone
 * wrong — and it would be stored in a single KV value that every evaluation reads.
 */
export const MAX_ALLOWLIST_ENTRIES = 200

/**
 * Parses admin input into the emails an allowlist save should resolve: one per line or comma, blanks
 * and duplicates dropped, lowercased so the lookup and the dedupe agree. Anything that isn't an email
 * address is rejected rather than sent to the lookup, so the admin gets "that isn't an email" instead
 * of the blanker "no account for that".
 *
 * Shared rather than implemented either side, because the admin panel counts what it is about to send
 * and the worker decides what to store: two implementations disagreeing means a save that reports
 * "1 user" and stores five. A comma-separated paste is exactly that case.
 */
export function parseAllowlistEmails(input: unknown): string[] {
	const raw = Array.isArray(input)
		? input.map((entry) => String(entry))
		: String(input ?? '').split(/[\n,]/)

	const emails: string[] = []
	for (const value of raw) {
		const email = value.trim().toLowerCase()
		if (!email) continue
		if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
			throw new Error(`"${value.trim()}" is not an email address`)
		}
		if (!emails.includes(email)) emails.push(email)
	}
	if (emails.length > MAX_ALLOWLIST_ENTRIES) {
		throw new Error(
			`An allowlist can name at most ${MAX_ALLOWLIST_ENTRIES} people; that is ${emails.length}`
		)
	}
	return emails
}

/** Returned by the user-facing endpoint — just the evaluated result, no server internals. */
export interface EvaluatedFeatureFlag {
	enabled: boolean
}

/** One unassociated or unverifiable asset in an admin asset-diagnostics report. */
export interface AdminFileAssetProblem {
	assetId: string
	objectName: string
	src: string
	fileIdMeta: string | null
	/** null = the bucket head check failed, not a confirmed absence */
	inBucket: boolean | null
	dbRow: { fileId: string } | null
}

/** Response of the admin file-assets diagnostics endpoint. */
export interface AdminFileAssetsResponseBody {
	file: Pick<TlaFile, 'id' | 'name' | 'owningGroupId' | 'isDeleted' | 'createSource'> | null
	/** null exists = not checked (prefix needs slug translation) or the check failed */
	source: { raw: string; exists: boolean | null } | null
	shapes: {
		total: number
		byType: Record<string, number>
	}
	assets: {
		/** Every asset record in the snapshot, including `external` ones */
		total: number
		associated: number
		pending: number
		/** Assets the association pass can't act on: bookmarks, non-http srcs, R2-invalid names */
		external: number
		oldFormatUrls: number
		missingInBucket: number
		headFailures: number
		/** Sums sizes of assets found in the uploads bucket; missing or failed heads contribute 0 */
		totalSizeBytes: number
		largestSizeBytes: number
		problems: AdminFileAssetProblem[]
	}
	dbRows: { forThisFile: number; orphaned: number }
	warnings: string[]
}

/**
 * Response of the admin file endpoint: the file row's metadata and who owns it, so an admin can
 * confirm they have the right file without opening it. Unlike the board-stats report, this names
 * people, so keep it out of issues and support replies.
 */
export interface AdminFileResponseBody {
	id: string
	name: string
	createdAt: number
	updatedAt: number
	isDeleted: boolean
	isEmpty: boolean
	shared: boolean
	sharedLinkType: string
	published: boolean
	publishedSlug: string
	lastPublished: number
	createSource: string | null
	/** null for a file with no owning workspace */
	workspace: { id: string; name: string; isDeleted: boolean } | null
	/** the owning workspace's owners */
	owners: { id: string; name: string; email: string }[]
}

/**
 * Response of the admin board-stats endpoint: the shape of a board without its contents.
 *
 * Every field is a count, an enum tally, a size, or a timestamp. Nothing here is text a user typed,
 * a URL they pasted, a shape id, or a person's id — so a report can be pasted into an issue, a
 * Sentry thread, or a support reply without leaking what's on the board or who made it. Anything
 * added here has to hold that line; use the asset diagnostics report when you need identifiers.
 */
export interface AdminFileStatsResponseBody {
	/** null when no `file` row exists — legacy rooms have a snapshot but no row */
	file: {
		ownerType: 'group' | 'none'
		createdAt: number
		updatedAt: number
		isDeleted: boolean
		isEmpty: boolean
		published: boolean
		shared: boolean
		sharedLinkType: string
		/** Only the prefix (`file`, `room`, `publish`, `local`, …); the id half would name a board */
		createSourceKind: string | null
	} | null
	snapshot: {
		/** Stored size of the snapshot object in R2; null when the head check failed */
		sizeBytes: number | null
		clock: number | null
		documentClock: number | null
		tombstones: number
		records: number
		recordsByTypeName: Record<string, number>
		/** Serialized schema version, for spotting boards stuck behind a migration */
		schemaVersion: number | null
		/** Per-record-type sequence numbers from the serialized schema, when it has them */
		sequences: Record<string, number> | null
	}
	pages: { total: number; maxShapesOnAPage: number; empty: number }
	shapes: {
		total: number
		byType: Record<string, number>
		/** Deepest parent chain; 1 means every shape sits directly on a page */
		maxDepth: number
		locked: number
		rotated: number
		/**
		 * Shapes whose parent chain doesn't end at a page: a missing or unusable `parentId`, a chain
		 * that stops on a record that isn't a page, or a chain long enough to be a cycle.
		 */
		orphaned: number
		/**
		 * Bounds covering the shapes parented directly to a page, from x/y plus w/h where the shape
		 * has them. Nested shapes are left out — their x/y is relative to their frame or group, so
		 * mixing the two would give a meaningless box. Rotation is ignored.
		 */
		extent: { width: number; height: number } | null
	}
	/** Lengths only — never the text itself */
	text: { shapesWithText: number; totalCharacters: number; longestCharacters: number }
	bindings: {
		total: number
		byType: Record<string, number>
		/**
		 * The first three partition every arrow shape by how many of its terminals have a binding
		 * record. Whether the bound shape still exists is the separate `dangling` count, so an arrow
		 * bound to a deleted shape shows up in both `boundOneEnd` and `dangling`.
		 */
		arrows: {
			boundBothEnds: number
			boundOneEnd: number
			unbound: number
			/** Bindings pointing at a shape that isn't in the snapshot */
			dangling: number
		}
	}
	/** Value tallies for the enum style props, keyed by prop name then value */
	styles: Record<string, Record<string, number>>
	assets: { total: number; byType: Record<string, number>; totalSizeBytes: number }
	collaboration: { visitors: number; commentThreads: number; comments: number }
	warnings: string[]
}

/** One row of the admin effect-outbox listing, with derived fields the UI needs. */
export interface AdminOutboxRow extends Omit<TlaEffectOutbox, 'createdAt' | 'nextRetryAt'> {
	/** ISO string: crosses the wire as JSON, not a kysely Date. */
	createdAt: string
	/** ISO string: crosses the wire as JSON, not a kysely Date. */
	nextRetryAt: string | null
	ageSeconds: number
	parked: boolean
	/** Current `file` row for tableName 'file' rows; null if hard-deleted or not a file row */
	currentEntity: TlaFile | null
}

/** Response of the admin effect-outbox row listing endpoint. */
export interface AdminOutboxRowsResponseBody {
	rows: AdminOutboxRow[]
}

/** Response of the admin effect-outbox stats endpoint. */
export interface AdminOutboxStatsResponseBody {
	outbox: {
		pending: number
		parked: number
		oldestPendingAgeSeconds: number | null
	}
}
