import { createBuilder, type CustomMutatorDefs, type Transaction } from '@rocicorp/zero'
import {
	assert,
	getIndexAbove,
	getIndexBelow,
	getIndicesAbove,
	IndexKey,
	type JsonObject,
	validateIndexKey,
	sortByIndex,
	sortByMaybeIndex,
	uniqueId,
} from '@tldraw/utils'
import {
	MAX_LIBRARY_META_LENGTH,
	MAX_LIBRARY_NAME_LENGTH,
	MAX_NUMBER_OF_LIBRARIES,
	MAX_NUMBER_OF_LIBRARY_ITEMS,
	MAX_NUMBER_OF_WORKSPACES,
	MAX_WORKSPACE_NAME_LENGTH,
} from './constants'
import { Role, can, isRole } from './roles'
import { FILE_PREFIX } from './routes'
import {
	immutableColumns,
	schema,
	TlaFile,
	TlaFilePartial,
	TlaFileState,
	TlaFileStatePartial,
	TlaFlags,
	TlaSchema,
	TlaUser,
	TlaUserPartial,
} from './tlaSchema'
import { FeatureFlagKey, ZErrorCode } from './types'

/** Query builder for mutators - uses Zero's createBuilder API */
const zql = createBuilder(schema)

type Tx = Transaction<TlaSchema>

/**
 * Parse a flags string into an array of individual flags.
 * Supports flags separated by commas, spaces, or both.
 * @param flags - The flags string to parse (e.g., "flag1,flag2" or "flag1 flag2")
 * @returns Array of individual flag strings
 */
export function parseFlags(flags: string | null | undefined): string[] {
	return flags?.split(/[,\s]+/).filter(Boolean) ?? []
}

/**
 * Check if a flags string contains a specific flag.
 * @param flags - The flags string to check
 * @param flag - The flag to look for
 * @returns true if the flag is present
 */
export function userHasFlag(flags: string | null | undefined, flag: TlaFlags): boolean {
	return parseFlags(flags).includes(flag)
}

function disallowImmutableMutations<
	S extends TlaFilePartial | TlaFileStatePartial | TlaUserPartial,
>(data: S, immutableColumns: Set<keyof S>) {
	for (const immutableColumn of immutableColumns) {
		assert(!(immutableColumn in data), ZErrorCode.forbidden)
	}
}

export type TlaMutators = ReturnType<typeof createMutators>

// A client timestamp more than 5s stale, or in the future, is replaced by the server's clock.
function ensureSensibleTimestamp(time: number) {
	// if a mutation took more than 5 seconds to reach the server, or is in the future, let's use the server's time
	const now = Date.now()
	return time < now - 5000 || time > now ? now : time
}

/**
 * Resolve the user's role in a workspace, or null if they aren't a member. Pair it
 * with `can` from ./roles: `const role = await getRole(...); assert(can(role, 'x'))`.
 */
async function getRole(
	tx: Tx,
	userId: string,
	workspaceId: string | null | undefined
): Promise<Role | null> {
	if (!workspaceId) return null
	// A user's personal/home workspace has an id equal to their userId; they own it.
	if (workspaceId === userId) return 'owner'
	const workspaceUser = await tx.run(
		zql.group_user.where('userId', '=', userId).where('groupId', '=', workspaceId).one()
	)
	return workspaceUser?.role ?? null
}

/**
 * The home workspace (group id === its owner's user id) is private: it can't be
 * invited to, left, deleted, or have its members managed. (It can be renamed.)
 * Throw if `workspaceId` is a home workspace, i.e. a user exists with a matching id.
 */
async function assertNotHomeWorkspace(tx: Tx, workspaceId: string) {
	const user = await tx.run(zql.user.where('id', '=', workspaceId).one())
	assert(!user, ZErrorCode.forbidden)
}

function assertValidId(id: string) {
	assert(id.match(/^[a-zA-Z0-9_-]+$/), ZErrorCode.bad_request)
	assert(id.length <= 32, ZErrorCode.bad_request)
	assert(id.length >= 16, ZErrorCode.bad_request)
}

/**
 * Check if a user has the required permissions for a file.
 * @param tx - The transaction
 * @param userId - The user ID to check permissions for
 * @param file - The file to check permissions on
 * @param allowGuestAccess - If true, shared files are accessible even if the user isn't a member
 */
async function assertUserCanAccessFileInternal(
	tx: Tx,
	userId: string,
	file: TlaFile,
	allowGuestAccess: boolean
) {
	assert(file, ZErrorCode.bad_request)
	assert(!file.isDeleted, ZErrorCode.bad_request)

	// If shared and we allow shared access, grant access immediately
	if (allowGuestAccess && file.shared) return

	assert(file.owningGroupId, ZErrorCode.bad_request)
	const role = await getRole(tx, userId, file.owningGroupId)
	assert(can(role, 'accessFiles'), ZErrorCode.forbidden)
}

/**
 * Check if a user can access (read) a file.
 * A user can access a file if:
 * - They are a member of the owning workspace (new model: user is in file.owningGroupId)
 * - The file is shared
 */
async function assertUserCanAccessFile(tx: Tx, userId: string, file: TlaFile) {
	await assertUserCanAccessFileInternal(tx, userId, file, true)
}

/**
 * Check if a user can update (write to) a file.
 * A user can update a file if:
 * - They are a member of the owning workspace (new model: user is in file.owningGroupId)
 * Note: Sharing only grants read access, not write access
 */
async function assertUserCanUpdateFile(tx: Tx, userId: string, file: TlaFile) {
	await assertUserCanAccessFileInternal(tx, userId, file, false)
}

async function assertUserCanAccessFileById(tx: Tx, userId: string, fileId: string) {
	const file = await tx.run(zql.file.where('id', '=', fileId).one())
	await assertUserCanAccessFile(tx, userId, file!)
}

const isBoolean = (value: unknown) => typeof value === 'boolean'
const isNumber = (value: unknown) => typeof value === 'number' && Number.isFinite(value)
const isShortString = (value: unknown) => typeof value === 'string' && value.length <= 64
/** For an optional column, where null unsets the preference and the editor's default applies. */
const orNull = (check: (value: unknown) => boolean) => (value: unknown) =>
	value === null || check(value)

/**
 * The user preferences `updateUserPreferences` may change, and what each accepts. The editor
 * preferences in UserPreferencesKeys, less colorScheme (an app embedding the editor owns its
 * theme) and name (so an agent's token cannot rename its user).
 */
const USER_PREFERENCE_VALIDATORS = {
	locale: orNull(isShortString),
	animationSpeed: orNull(isNumber),
	areKeyboardShortcutsEnabled: orNull(isBoolean),
	edgeScrollSpeed: orNull(isNumber),
	isSnapMode: orNull(isBoolean),
	isWrapMode: orNull(isBoolean),
	isDynamicSizeMode: orNull(isBoolean),
	isPasteAtCursorMode: orNull(isBoolean),
	enhancedA11yMode: orNull(isBoolean),
	inputMode: orNull((value) => value === 'trackpad' || value === 'mouse'),
	isZoomDirectionInverted: orNull(isBoolean),
	showTooltips: orNull(isBoolean),
	// Not null: the column is required.
	color: isShortString,
} satisfies Partial<Record<keyof TlaUser, (value: unknown) => boolean>>

export type TlaUserPreferenceKey = keyof typeof USER_PREFERENCE_VALIDATORS

/** The keys `updateUserPreferences` accepts, for callers that narrow it further. */
export const USER_PREFERENCE_KEYS = Object.keys(
	USER_PREFERENCE_VALIDATORS
) as readonly TlaUserPreferenceKey[]

/** A library or item name as stored: trimmed, clamped like a workspace name, never blank. */
export function libraryName(name: string) {
	assert(typeof name === 'string', ZErrorCode.bad_request)
	const clamped = name.trim().slice(0, MAX_LIBRARY_NAME_LENGTH)
	assert(clamped.length > 0, ZErrorCode.bad_request)
	return clamped
}

function assertValidLibraryMeta(meta: JsonObject) {
	assert(meta && typeof meta === 'object' && !Array.isArray(meta), ZErrorCode.bad_request)
	assert(JSON.stringify(meta).length <= MAX_LIBRARY_META_LENGTH, ZErrorCode.bad_request)
}

/**
 * Resolve a library the user may change: their role in its owning workspace must grant
 * `manageLibraries`. Any member can, the same as seeing it in the libraries query.
 */
async function assertCanManageLibrary(tx: Tx, userId: string, libraryId: string) {
	assert(libraryId, ZErrorCode.bad_request)
	const library = await tx.run(zql.library.where('id', '=', libraryId).one())
	assert(library, ZErrorCode.bad_request)
	const role = await getRole(tx, userId, library.owningGroupId)
	assert(can(role, 'manageLibraries'), ZErrorCode.forbidden)
	return library
}

async function assertCanManageLibraryItem(tx: Tx, userId: string, itemId: string) {
	assert(itemId, ZErrorCode.bad_request)
	const item = await tx.run(zql.library_item.where('id', '=', itemId).one())
	assert(item, ZErrorCode.bad_request)
	await assertCanManageLibrary(tx, userId, item.libraryId)
	return item
}

/**
 * Counts the rows of `table` whose `column` is `id`, for a cap. Locks the row they belong to first,
 * as the sync worker's library routes do, so concurrent adds into it count one at a time; NO KEY so
 * inserts whose foreign keys reference it aren't blocked. Counted in SQL rather than by reading
 * every row.
 */
async function countUnderLock(
	tx: Extract<Tx, { location: 'server' }>,
	lockTable: 'group' | 'library',
	table: 'library' | 'library_item',
	column: 'owningGroupId' | 'libraryId',
	id: string
) {
	await tx.dbTransaction.query(`select 1 from "${lockTable}" where "id" = $1 for no key update`, [
		id,
	])
	const [row] = Array.from(
		await tx.dbTransaction.query(`select count(*) from "${table}" where "${column}" = $1`, [id])
	) as { count: number | string }[]
	return Number(row?.count ?? 0)
}

/** Refuses another library in a workspace that has {@link MAX_NUMBER_OF_LIBRARIES}. */
async function assertWorkspaceHasRoomForLibrary(tx: Tx, owningGroupId: string) {
	const count =
		tx.location === 'server'
			? await countUnderLock(tx, 'group', 'library', 'owningGroupId', owningGroupId)
			: (await tx.run(zql.library.where('owningGroupId', '=', owningGroupId))).length
	assert(count < MAX_NUMBER_OF_LIBRARIES, ZErrorCode.max_libraries_reached)
}

// Longer than any key reordering makes: a key grows by about a character each time an item is put
// between the same two neighbours.
const MAX_LIBRARY_ITEM_INDEX_LENGTH = 256

/**
 * Whether the value is an index a library item may be given. validateIndexKey checks a key's shape
 * but not its characters, and a key with one outside the base-62 digits, such as 'a~', sorts above
 * every other in its library, where no key can be made above it: nothing could then be added or
 * moved into that library.
 */
function isIndexKey(value: string) {
	if (value.length > MAX_LIBRARY_ITEM_INDEX_LENGTH || !/^[A-Za-z][0-9A-Za-z]+$/.test(value)) {
		return false
	}
	try {
		validateIndexKey(value)
		return true
	} catch {
		return false
	}
}

/** Refuses another item in a library that has {@link MAX_NUMBER_OF_LIBRARY_ITEMS}. */
async function assertLibraryHasRoomForItem(tx: Tx, libraryId: string) {
	const count =
		tx.location === 'server'
			? await countUnderLock(tx, 'library', 'library_item', 'libraryId', libraryId)
			: (await tx.run(zql.library_item.where('libraryId', '=', libraryId))).length
	assert(count < MAX_NUMBER_OF_LIBRARY_ITEMS, ZErrorCode.max_library_items_reached)
}

/**
 * Deletes a library. Its items go with it: the foreign key cascades in Postgres, deleting their
 * library_item_object rows, which queues their objects' deletion, but a client's local store has
 * no cascade.
 */
async function deleteLibrary(tx: Tx, id: string) {
	if (tx.location !== 'server') {
		const items = await tx.run(zql.library_item.where('libraryId', '=', id))
		for (const item of items) await tx.mutate.library_item.delete({ id: item.id })
		const added = await tx.run(zql.file_library.where('libraryId', '=', id))
		for (const { fileId } of added) {
			await tx.mutate.file_library.delete({ fileId, libraryId: id })
		}
	}
	await tx.mutate.library.delete({ id })
}

/**
 * Whether the user may delete the library and deleting it loses nothing: it has no items, or it's
 * a starter pack's copy nobody has changed (its `meta` still has the pack's `packId`) and no file
 * shows it any more. On the server the library's row is locked first: an item or a file link added
 * concurrently either commits before the check, which then sees it, or waits for the delete and
 * fails its foreign key. Without the lock the delete's cascade would take a row committed after
 * the check.
 */
async function canDeleteDisposableLibrary(tx: Tx, userId: string, libraryId: string) {
	if (tx.location === 'server') {
		await tx.dbTransaction.query(`select 1 from "library" where "id" = $1 for update`, [libraryId])
	}
	const library = await tx.run(zql.library.where('id', '=', libraryId).one())
	if (!library || library.isDefault) return false
	if (!can(await getRole(tx, userId, library.owningGroupId), 'manageLibraries')) return false
	if (!(await tx.run(zql.library_item.where('libraryId', '=', libraryId).one()))) return true
	if (library.meta.packId === undefined) return false
	return !(await tx.run(zql.file_library.where('libraryId', '=', libraryId).one()))
}

/**
 * Makes a starter pack's copy an ordinary library once it's changed, by dropping the `packId` its
 * `meta` records: the pack then offers a fresh copy, and removing this one from its last file keeps
 * it.
 */
async function clearPackId(tx: Tx, libraryId: string) {
	const library = await tx.run(zql.library.where('id', '=', libraryId).one())
	if (!library || library.meta.packId === undefined) return
	const { packId: _packId, ...meta } = library.meta
	await tx.mutate.library.update({ id: libraryId, meta })
}

/**
 * Refuses on the server unless the `libraries` flag is on for the user. The client skips it: its UI
 * is behind the same flag.
 */
async function assertLibrariesEnabled(tx: Tx, options: MutatorOptions) {
	if (tx.location !== 'server') return
	const { isFeatureEnabled } = options
	assert(isFeatureEnabled && (await isFeatureEnabled('libraries')), ZErrorCode.forbidden)
}

export interface MutatorOptions {
	/**
	 * Whether a feature flag is on for the user, for mutators the server gates on one. Server only;
	 * without it every such flag reads as off there.
	 */
	isFeatureEnabled?(flag: FeatureFlagKey): Promise<boolean>
}

export function createMutators(userId: string, options: MutatorOptions = {}) {
	const mutators = {
		user: {
			update: async (tx: Tx, user: TlaUserPartial) => {
				assert(userId === user.id, ZErrorCode.forbidden)
				disallowImmutableMutations(user, immutableColumns.user)
				await tx.mutate.user.update(user)
			},
		},
		/** Sets the caller's own editor preferences, and nothing else on their user row. */
		updateUserPreferences: async (
			tx: Tx,
			preferences: Partial<Pick<TlaUser, TlaUserPreferenceKey>>
		) => {
			const entries = Object.entries(preferences)
			for (const [key, value] of entries) {
				assert(Object.hasOwn(USER_PREFERENCE_VALIDATORS, key), ZErrorCode.forbidden)
				assert(
					USER_PREFERENCE_VALIDATORS[key as TlaUserPreferenceKey](value),
					ZErrorCode.bad_request
				)
			}
			if (entries.length === 0) return
			await tx.mutate.user.update({ ...preferences, id: userId })
		},
		file: {
			update: async (tx: Tx, _file: TlaFilePartial) => {
				disallowImmutableMutations(_file, immutableColumns.file)
				const file = await tx.run(zql.file.where('id', '=', _file.id).one())
				await assertUserCanUpdateFile(tx, userId, file!)

				await tx.mutate.file.update({
					..._file,
					id: file!.id,
				})
			},
		},
		file_state: {
			/** @deprecated now update creates if not exists */
			insert: async (tx: Tx, fileState: TlaFileState) => {
				assert(fileState.userId === userId, ZErrorCode.forbidden)
				if (tx.location === 'server') {
					// Verify the user has access to this file
					await assertUserCanAccessFileById(tx, userId, fileState.fileId)
				}
				// use upsert under the hood here for a little fault tolerance
				await tx.mutate.file_state.upsert(fileState)
			},
			update: async (tx: Tx, fileState: TlaFileStatePartial) => {
				assert(fileState.userId === userId, ZErrorCode.forbidden)
				disallowImmutableMutations(fileState, immutableColumns.file_state)
				if (tx.location === 'server') {
					// Verify the user has access to this file
					await assertUserCanAccessFileById(tx, userId, fileState.fileId)
				}
				const exists = await tx.run(
					zql.file_state.where('fileId', '=', fileState.fileId).where('userId', '=', userId).one()
				)

				// if the file state does not exist, do nothing
				if (!exists) return

				await tx.mutate.file_state.upsert(fileState)
			},
		},

		library: {
			/**
			 * Creates an empty library in a workspace the user is a member of. Items are added by
			 * the sync worker, which stores their content first.
			 */
			create: async (
				tx: Tx,
				{
					id,
					name,
					owningGroupId,
					meta = {},
				}: { id: string; name: string; owningGroupId: string; meta?: JsonObject }
			) => {
				await assertLibrariesEnabled(tx, options)
				assertValidId(id)
				assertValidLibraryMeta(meta)
				const role = await getRole(tx, userId, owningGroupId)
				assert(can(role, 'manageLibraries'), ZErrorCode.forbidden)
				// The server's insert ignores a conflicting id, which would report success for nothing.
				const existing = await tx.run(zql.library.where('id', '=', id).one())
				assert(!existing, ZErrorCode.bad_request)
				await assertWorkspaceHasRoomForLibrary(tx, owningGroupId)
				const now = Date.now()
				await tx.mutate.library.insert({
					id,
					name: libraryName(name),
					owningGroupId,
					createdBy: userId,
					createdAt: now,
					updatedAt: now,
					meta,
					isDefault: false,
					fileCount: 0,
					itemCount: 0,
				})
			},
			/**
			 * Creates the user's default library, in their home workspace, unless they have one.
			 * Refuses an id that names another library.
			 */
			ensureDefault: async (tx: Tx, { id, name }: { id: string; name: string }) => {
				await assertLibrariesEnabled(tx, options)
				if (tx.location === 'server') {
					// Tabs that race each send this. Without the lock both find no default and the second
					// insert fails library_one_default_per_user_idx; with it the second waits for the
					// first to commit, then finds its library.
					await tx.dbTransaction.query(`select 1 from "group" where "id" = $1 for no key update`, [
						userId,
					])
				}
				const current = await tx.run(
					zql.library.where('owningGroupId', '=', userId).where('isDefault', '=', true).one()
				)
				if (current) return
				assertValidId(id)
				const existing = await tx.run(zql.library.where('id', '=', id).one())
				assert(!existing, ZErrorCode.bad_request)
				const now = Date.now()
				await tx.mutate.library.insert({
					id,
					name: libraryName(name),
					owningGroupId: userId,
					createdBy: userId,
					createdAt: now,
					updatedAt: now,
					meta: {},
					isDefault: true,
					fileCount: 0,
					itemCount: 0,
				})
			},
			/** Renames a library. The user's default library keeps its name. */
			rename: async (tx: Tx, { id, name }: { id: string; name: string }) => {
				await assertLibrariesEnabled(tx, options)
				const library = await assertCanManageLibrary(tx, userId, id)
				assert(!library.isDefault, ZErrorCode.forbidden)
				await tx.mutate.library.update({ id, name: libraryName(name), updatedAt: Date.now() })
				await clearPackId(tx, id)
			},
			/** Deletes a library with its items. The user's default library is never deleted. */
			delete: async (tx: Tx, { id }: { id: string }) => {
				await assertLibrariesEnabled(tx, options)
				const library = await assertCanManageLibrary(tx, userId, id)
				assert(!library.isDefault, ZErrorCode.forbidden)
				await deleteLibrary(tx, id)
			},
		},

		library_item: {
			/** Changes an item's name or meta. Meta is merged key by key, as the editor merges a shape's. */
			update: async (
				tx: Tx,
				{ id, name, meta }: { id: string; name?: string; meta?: JsonObject }
			) => {
				await assertLibrariesEnabled(tx, options)
				const item = await assertCanManageLibraryItem(tx, userId, id)
				if (meta !== undefined) assertValidLibraryMeta(meta)
				const merged = meta === undefined ? undefined : { ...item.meta, ...meta }
				if (merged) assertValidLibraryMeta(merged)
				await tx.mutate.library_item.update({
					id,
					...(name === undefined ? {} : { name: libraryName(name) }),
					...(merged === undefined ? {} : { meta: merged }),
					updatedAt: Date.now(),
				})
				await clearPackId(tx, item.libraryId)
			},
			delete: async (tx: Tx, { id }: { id: string }) => {
				await assertLibrariesEnabled(tx, options)
				const { libraryId } = await assertCanManageLibraryItem(tx, userId, id)
				await tx.mutate.library_item.delete({ id })
				await clearPackId(tx, libraryId)
			},
			/**
			 * Gives an item a new index, moving it among its library's items. Refuses one another item
			 * in the library has: no two share one.
			 */
			reorder: async (tx: Tx, { id, index }: { id: string; index: string }) => {
				await assertLibrariesEnabled(tx, options)
				const { libraryId } = await assertCanManageLibraryItem(tx, userId, id)
				assert(typeof index === 'string' && isIndexKey(index), ZErrorCode.bad_request)
				if (tx.location === 'server') {
					// As when adding or moving items in: without it two writers can both find the index
					// free and the second fails library_item_library_id_index_idx.
					await tx.dbTransaction.query(
						`select 1 from "library" where "id" = $1 for no key update`,
						[libraryId]
					)
				}
				const taken = await tx.run(
					zql.library_item.where('libraryId', '=', libraryId).where('index', '=', index).one()
				)
				assert(!taken || taken.id === id, ZErrorCode.bad_request)
				await tx.mutate.library_item.update({ id, index, updatedAt: Date.now() })
				await clearPackId(tx, libraryId)
			},
			/** Moves an item to another library, which may belong to another workspace. */
			move: async (tx: Tx, { id, libraryId }: { id: string; libraryId: string }) => {
				await assertLibrariesEnabled(tx, options)
				const { libraryId: fromLibraryId } = await assertCanManageLibraryItem(tx, userId, id)
				if (fromLibraryId === libraryId) return
				await assertCanManageLibrary(tx, userId, libraryId)
				await assertLibraryHasRoomForItem(tx, libraryId)
				const last = await tx.run(
					zql.library_item.where('libraryId', '=', libraryId).orderBy('index', 'desc').one()
				)
				const index = getIndexAbove(last?.index as IndexKey | undefined)
				await tx.mutate.library_item.update({ id, libraryId, index, updatedAt: Date.now() })
				await clearPackId(tx, fromLibraryId)
				await clearPackId(tx, libraryId)
			},
		},

		file_library: {
			/** Adds a library the user can see to a file they can edit. */
			add: async (tx: Tx, { fileId, libraryId }: { fileId: string; libraryId: string }) => {
				await assertLibrariesEnabled(tx, options)
				const file = await tx.run(zql.file.where('id', '=', fileId).one())
				await assertUserCanUpdateFile(tx, userId, file!)
				assert(libraryId, ZErrorCode.bad_request)
				const library = await tx.run(zql.library.where('id', '=', libraryId).one())
				assert(library, ZErrorCode.bad_request)
				assert(isRole(await getRole(tx, userId, library.owningGroupId)), ZErrorCode.forbidden)
				// A default library is private to its owner, who sees it on every board without a link;
				// a link would show it to everyone with access to the file.
				assert(!library.isDefault, ZErrorCode.forbidden)
				const existing = await tx.run(
					zql.file_library.where('fileId', '=', fileId).where('libraryId', '=', libraryId).one()
				)
				if (existing) return
				await tx.mutate.file_library.insert({
					fileId,
					libraryId,
					addedBy: userId,
					addedAt: Date.now(),
				})
			},
			/**
			 * Orders the libraries added to a file the user can edit, as `libraryIds` lists them. A
			 * library added since the client listed them isn't in the list, and keeps its place after
			 * the rest; ids of libraries the file doesn't have are ignored.
			 */
			reorder: async (tx: Tx, { fileId, libraryIds }: { fileId: string; libraryIds: string[] }) => {
				await assertLibrariesEnabled(tx, options)
				const file = await tx.run(zql.file.where('id', '=', fileId).one())
				await assertUserCanUpdateFile(tx, userId, file!)
				assert(
					Array.isArray(libraryIds) && libraryIds.every((id) => typeof id === 'string'),
					ZErrorCode.bad_request
				)
				const added = await tx.run(zql.file_library.where('fileId', '=', fileId))
				const current = new Map(added.map((row) => [row.libraryId, row.sortIndex ?? null]))
				const ordered = [...new Set(libraryIds)].filter((libraryId) => current.has(libraryId))
				const keys = ordered.map((libraryId) => current.get(libraryId))
				if (keys.every((key, i) => key != null && (i === 0 || key > keys[i - 1]!))) return
				const sortIndexes = getIndicesAbove(null, ordered.length)
				for (let i = 0; i < ordered.length; i++) {
					await tx.mutate.file_library.update({
						fileId,
						libraryId: ordered[i],
						sortIndex: sortIndexes[i],
					})
				}
			},
			/**
			 * Removes a library from a file. With `deleteIfDisposable`, also deletes the library if
			 * that loses nothing and the user may delete it (see canDeleteDisposableLibrary); otherwise
			 * only the link goes.
			 */
			remove: async (
				tx: Tx,
				{
					fileId,
					libraryId,
					deleteIfDisposable = false,
				}: { fileId: string; libraryId: string; deleteIfDisposable?: boolean }
			) => {
				await assertLibrariesEnabled(tx, options)
				const file = await tx.run(zql.file.where('id', '=', fileId).one())
				await assertUserCanUpdateFile(tx, userId, file!)
				await tx.mutate.file_library.delete({ fileId, libraryId })
				if (deleteIfDisposable && (await canDeleteDisposableLibrary(tx, userId, libraryId))) {
					await deleteLibrary(tx, libraryId)
				}
			},
		},

		comment: {
			/**
			 * Mark a comment as read by the current user. Row present = read; readAt is stored so
			 * an "edits reset unread" rule can later be added client-side without a migration.
			 */
			markRead: async (tx: Tx, { commentId, readAt }: { commentId: string; readAt: number }) => {
				if (tx.location === 'server') {
					// Verify the comment exists and the user can access its file
					const comment = await tx.run(zql.comment.where('id', '=', commentId).one())
					assert(comment, ZErrorCode.bad_request)
					await assertUserCanAccessFileById(tx, userId, comment.fileId)
				}
				await tx.mutate.comment_read.upsert({
					userId,
					commentId,
					readAt: ensureSensibleTimestamp(readAt),
				})
			},
			/**
			 * Mark a batch of comments as read by the current user in one mutation — opening a thread
			 * or "mark all read" would otherwise pay a mutation (comment lookup, file lookup, access
			 * check) per comment. One access check per distinct fileId covers the whole batch.
			 */
			markManyRead: async (
				tx: Tx,
				{ commentIds, readAt }: { commentIds: string[]; readAt: number }
			) => {
				const uniqueIds = [...new Set(commentIds)]
				if (uniqueIds.length === 0) return
				if (tx.location === 'server') {
					// Verify every comment exists and the user can access each involved file
					const comments = await tx.run(zql.comment.where('id', 'IN', uniqueIds))
					assert(comments.length === uniqueIds.length, ZErrorCode.bad_request)
					for (const fileId of new Set(comments.map((comment) => comment.fileId))) {
						await assertUserCanAccessFileById(tx, userId, fileId)
					}
				}
				const timestamp = ensureSensibleTimestamp(readAt)
				for (const commentId of uniqueIds) {
					await tx.mutate.comment_read.upsert({ userId, commentId, readAt: timestamp })
				}
			},
			/** Mark a comment as unread by deleting the current user's read row. Own-row-only by construction. */
			markUnread: async (tx: Tx, { commentId }: { commentId: string }) => {
				await tx.mutate.comment_read.delete({ userId, commentId })
			},
		},

		createFile: async (
			tx: Tx,
			{
				fileId,
				workspaceId,
				name,
				time,
				createSource,
			}: {
				fileId: string
				workspaceId: string
				name: string
				time: number
				createSource: string | null
			}
		) => {
			time = ensureSensibleTimestamp(time)

			// Security: when a new file is seeded from another app file (the Duplicate
			// action sets `createSource` to `${FILE_PREFIX}/${sourceFileId}`), the user
			// must be able to read that source file. The content copy happens later in
			// the worker (handleFileCreateFromSource), which trusts `createSource`
			// verbatim, so the authorization has to happen here at creation time.
			// Without this, a user who can still see a file they've lost access to — or
			// who merely knows its id — could duplicate it and obtain an owned, editable
			// copy of content they cannot read. Checked on the server only, matching the
			// other file-access checks in this file (the optimistic client run may not
			// have the source file synced). Other `createSource` prefixes (published,
			// legacy rooms, local files) are intentionally not gated here.
			if (tx.location === 'server' && createSource) {
				const [prefix, sourceFileId] = createSource.split('/')
				if (prefix === FILE_PREFIX) {
					await assertUserCanAccessFileById(tx, userId, sourceFileId)
				}
			}

			const file = await tx.run(zql.file.where('id', '=', fileId).one())
			assert(!file, ZErrorCode.bad_request)
			assertValidId(fileId)
			assertValidId(workspaceId)
			assert(name.trim(), ZErrorCode.bad_request)
			// Authorize via getRole, not a raw group_user lookup: the home workspace
			// (id === userId) is implicitly owned and may have no group_user row, yet
			// the user must still be able to create files in it. A raw row check would
			// reject that case, leaving an empty home un-switchable (selecting it from
			// the switcher creates-then-opens a file, which silently fails). Every other
			// workspace op already authorizes through getRole/can for the same reason.
			const role = await getRole(tx, userId, workspaceId)
			assert(can(role, 'addFiles'), ZErrorCode.forbidden)

			// create file row, group_file row, file_state row
			await tx.mutate.file.insert({
				id: fileId,
				name,
				owningGroupId: workspaceId,
				ownerName: '',
				thumbnail: '',
				shared: true,
				sharedLinkType: 'edit',
				isEmpty: true,
				published: false,
				lastPublished: 0,
				publishedSlug: uniqueId(),
				createdAt: time,
				updatedAt: time,
				isDeleted: false,
				createSource,
			})
			await tx.mutate.group_file.insert({
				fileId,
				groupId: workspaceId,
				createdAt: time,
				updatedAt: time,
				index: null,
			})
			await tx.mutate.file_state.insert({
				fileId,
				userId,
				lastEditAt: null,
				lastVisitAt: null,
				firstVisitAt: null,
				lastSessionState: null,
			})
		},

		pinFile: async (
			tx: Tx,
			{ fileId, workspaceId, index }: { fileId: string; workspaceId: string; index?: IndexKey }
		) => {
			assert(fileId, ZErrorCode.bad_request)
			assert(typeof index === 'string' || index == null, ZErrorCode.bad_request)
			assert(workspaceId, ZErrorCode.bad_request)
			// Without this any signed-in user who knows a (fileId, workspaceId) pair — a guest who
			// opened a shared link, a removed member — could rewrite that workspace's pin order.
			assert(can(await getRole(tx, userId, workspaceId), 'accessFiles'), ZErrorCode.forbidden)

			// Pinned files are group_file rows with a non-null index.
			// New pins go above the workspace's current top pinned file.
			let indexToUse = index
			if (indexToUse == null) {
				const allWorkspaceFiles = await tx.run(zql.group_file.where('groupId', '=', workspaceId))
				const otherPinnedFiles = allWorkspaceFiles
					.filter((gf) => gf.index !== null)
					.sort(sortByMaybeIndex)
				indexToUse = getIndexBelow(otherPinnedFiles[0]?.index)
			}

			await tx.mutate.group_file.update({
				fileId,
				groupId: workspaceId,
				index: indexToUse,
			})
		},

		unpinFile: async (tx: Tx, { fileId, workspaceId }: { fileId: string; workspaceId: string }) => {
			assert(fileId, ZErrorCode.bad_request)
			assert(workspaceId, ZErrorCode.bad_request)
			// See pinFile.
			assert(can(await getRole(tx, userId, workspaceId), 'accessFiles'), ZErrorCode.forbidden)

			await tx.mutate.group_file.update({
				fileId,
				groupId: workspaceId,
				index: null,
			})
		},

		removeFileFromWorkspace: async (
			tx: Tx,
			{ fileId, workspaceId }: { fileId: string; workspaceId: string }
		) => {
			assert(fileId, ZErrorCode.bad_request)
			assert(workspaceId, ZErrorCode.bad_request)
			const role = await getRole(tx, userId, workspaceId)
			assert(can(role, 'removeFiles'), ZErrorCode.forbidden)
			const file = await tx.run(zql.file.where('id', '=', fileId).one())
			assert(file, ZErrorCode.bad_request)

			await tx.mutate.file_state.delete({ fileId, userId })
			await tx.mutate.group_file.delete({ fileId, groupId: workspaceId })
			if (file.owningGroupId === workspaceId) {
				await tx.mutate.file.update({ id: fileId, isDeleted: true })
			}
		},
		onEnterFile: async (tx: Tx, { fileId, time }: { fileId: string; time: number }) => {
			assert(fileId, ZErrorCode.bad_request)
			time = ensureSensibleTimestamp(time)

			const file = await tx.run(zql.file.where('id', '=', fileId).one())

			// Verify the user has permission to access this file
			if (tx.location === 'server') {
				await assertUserCanAccessFile(tx, userId, file!)
			}

			// If we get here, the user has legitimate access to the file
			await tx.mutate.file_state.upsert({ fileId, userId, firstVisitAt: time })

			// Add a visited file to the user's home group so it shows as a "guest file" in the
			// sidebar — unless it's already visible to the user somewhere else. A file is listed
			// in a workspace only when that workspace actually OWNS it (getWorkspaceFilesSorted
			// lists a non-home workspace's file only when owningGroupId === workspaceId), so the
			// only thing that should suppress the home link is the file being owned by a
			// workspace the user belongs to.
			//
			// We deliberately do NOT key off "any group_file row in one of my groups": a
			// stale/mislinked row (e.g. a leftover from the removed drag-to-link feature,
			// #9107/#9254, or a create-workspace-race mirror) points at a workspace that does
			// not own the file, so it shows the file nowhere. Counting it here would skip the
			// home link and make the file invisible in the sidebar entirely.
			const alreadyLinkedInHome = await tx.run(
				zql.group_file.where('fileId', '=', fileId).where('groupId', '=', userId).one()
			)
			if (!alreadyLinkedInHome) {
				// getRole returns null when the user isn't a member of the file's owning
				// workspace (and for a null owningGroupId), so this is true only when the file
				// is genuinely owned by a workspace the user belongs to.
				const ownedByOneOfMyWorkspaces = (await getRole(tx, userId, file?.owningGroupId)) !== null
				if (!ownedByOneOfMyWorkspaces) {
					await tx.mutate.group_file.insert({
						fileId,
						groupId: userId,
						createdAt: time,
						updatedAt: time,
						index: null,
					})
				}
			}
		},
		createWorkspace: async (tx: Tx, { id, name }: { id: string; name: string }) => {
			assertValidId(id)
			// Server inserts are ON CONFLICT DO NOTHING, so reusing an existing id would skip the
			// group insert yet still make the caller its owner below. Home workspace ids are user
			// ids, refused by prefix too so a home can't be squatted before its user row exists.
			assert(!id.startsWith('user_'), ZErrorCode.forbidden)
			await assertNotHomeWorkspace(tx, id)
			const existingGroup = await tx.run(zql.group.where('id', '=', id).one())
			assert(!existingGroup, ZErrorCode.forbidden)

			const clampedName = name.trim().slice(0, MAX_WORKSPACE_NAME_LENGTH)
			assert(clampedName, ZErrorCode.bad_request)

			// Enforce the workspace limit before creating anything.
			const existingWorkspaces = await tx.run(zql.group_user.where('userId', '=', userId))
			assert(
				existingWorkspaces.length < MAX_NUMBER_OF_WORKSPACES,
				ZErrorCode.max_workspaces_reached
			)

			await tx.mutate.group.insert({
				id,
				name: clampedName,
				inviteSecret: tx.location === 'server' ? uniqueId() : null,
				inviteLinkEnabled: true,
				isDeleted: false,
				createdAt: Date.now(),
				updatedAt: Date.now(),
			})

			// Use tldraw's fractional indexing to place the new workspace at the top
			// (the workspace list sorts ascending, so the lowest index renders first)
			const lowest = existingWorkspaces.sort(sortByIndex)[0]?.index
			// First workspace gets 'a1'; otherwise generate a new index below the current lowest
			const index = lowest === undefined ? ('a1' as IndexKey) : getIndexBelow(lowest)

			await tx.mutate.group_user.insert({
				userId,
				groupId: id,
				// these are set by the trigger
				userName: '',
				userColor: '#000000',
				role: 'owner',
				createdAt: Date.now(),
				updatedAt: Date.now(),
				index,
			})
		},
		updateWorkspace: async (tx: Tx, { id, name }: { id: string; name: string }) => {
			assert(id, ZErrorCode.bad_request)
			assert(name && name.trim(), ZErrorCode.bad_request)
			// The home workspace can be renamed (unlike other home-workspace actions),
			// so it's intentionally not guarded by assertNotHomeWorkspace here.
			const role = await getRole(tx, userId, id)
			assert(can(role, 'manageWorkspace'), ZErrorCode.forbidden)

			await tx.mutate.group.update({
				id,
				name: name.trim().slice(0, MAX_WORKSPACE_NAME_LENGTH),
			})
		},
		regenerateWorkspaceInviteSecret: async (tx: Tx, { id }: { id: string }) => {
			assert(id, ZErrorCode.bad_request)
			await assertNotHomeWorkspace(tx, id)

			const role = await getRole(tx, userId, id)
			assert(can(role, 'manageWorkspace'), ZErrorCode.forbidden)

			if (tx.location === 'server') {
				await tx.mutate.group.update({ id, inviteSecret: uniqueId() })
			}
		},
		setWorkspaceInviteLinkEnabled: async (
			tx: Tx,
			{ id, enabled }: { id: string; enabled: boolean }
		) => {
			assert(id, ZErrorCode.bad_request)
			await assertNotHomeWorkspace(tx, id)

			const role = await getRole(tx, userId, id)
			assert(can(role, 'manageWorkspace'), ZErrorCode.forbidden)

			// Flip the flag only; inviteSecret is preserved so re-enabling restores the
			// same link.
			await tx.mutate.group.update({ id, inviteLinkEnabled: enabled })
		},
		setWorkspaceMemberRole: async (
			tx: Tx,
			{
				workspaceId,
				targetUserId,
				role: targetRole,
			}: { workspaceId: string; targetUserId: string; role: Role }
		) => {
			assert(workspaceId, ZErrorCode.bad_request)
			assert(targetUserId, ZErrorCode.bad_request)
			assert(isRole(targetRole), ZErrorCode.bad_request)
			await assertNotHomeWorkspace(tx, workspaceId)

			const role = await getRole(tx, userId, workspaceId)
			assert(can(role, 'manageWorkspace'), ZErrorCode.forbidden)

			// Target must be a member
			const targetMembership = await tx.run(
				zql.group_user.where('userId', '=', targetUserId).where('groupId', '=', workspaceId).one()
			)
			assert(targetMembership, ZErrorCode.bad_request)

			if (targetMembership.role === targetRole) return

			// Invariant (not a capability): a group must always keep at least one
			// owner, so the last owner can't be demoted away from owner.
			if (targetMembership.role === 'owner' && targetRole !== 'owner') {
				const owners = await tx.run(
					zql.group_user.where('groupId', '=', workspaceId).where('role', '=', 'owner')
				)
				assert(owners.length > 1, ZErrorCode.forbidden)
			}

			await tx.mutate.group_user.update({
				userId: targetUserId,
				groupId: workspaceId,
				role: targetRole,
			})
		},
		removeWorkspaceMember: async (
			tx: Tx,
			{ workspaceId, targetUserId }: { workspaceId: string; targetUserId: string }
		) => {
			assert(workspaceId, ZErrorCode.bad_request)
			assert(targetUserId, ZErrorCode.bad_request)
			await assertNotHomeWorkspace(tx, workspaceId)

			const role = await getRole(tx, userId, workspaceId)
			assert(can(role, 'manageWorkspace'), ZErrorCode.forbidden)

			// Target must be a member
			const targetMembership = await tx.run(
				zql.group_user.where('userId', '=', targetUserId).where('groupId', '=', workspaceId).one()
			)
			assert(targetMembership, ZErrorCode.bad_request)

			// Invariant (not a capability): a group must always keep at least one
			// owner, so the last owner can't be removed.
			if (targetMembership.role === 'owner') {
				const owners = await tx.run(
					zql.group_user.where('groupId', '=', workspaceId).where('role', '=', 'owner')
				)
				assert(owners.length > 1, ZErrorCode.forbidden)
			}

			await tx.mutate.group_user.delete({ userId: targetUserId, groupId: workspaceId })
		},
		leaveWorkspace: async (tx: Tx, { workspaceId }: { workspaceId: string }) => {
			assert(workspaceId, ZErrorCode.bad_request)
			await assertNotHomeWorkspace(tx, workspaceId)
			const owners = await tx.run(
				zql.group_user.where('groupId', '=', workspaceId).where('role', '=', 'owner')
			)
			const isOnlyOwner = owners.length === 1 && owners[0].userId === userId
			// Invariant (not a capability): a group must always keep at least one
			// owner, so the last owner can't leave — they must delete the group instead.
			assert(!isOnlyOwner, ZErrorCode.forbidden)
			await tx.mutate.group_user.delete({ userId, groupId: workspaceId })
		},
		deleteWorkspace: async (tx: Tx, { id }: { id: string }) => {
			assert(id, ZErrorCode.bad_request)
			await assertNotHomeWorkspace(tx, id)
			const role = await getRole(tx, userId, id)
			assert(can(role, 'manageWorkspace'), ZErrorCode.forbidden)

			// Delete all workspace files
			const workspaceFileRows = await tx.run(zql.group_file.where('groupId', '=', id))
			for (const workspaceFile of workspaceFileRows) {
				await tx.mutate.group_file.delete({ fileId: workspaceFile.fileId, groupId: id })
			}

			// Mark all files owned by this workspace as deleted
			const files = await tx.run(zql.file.where('owningGroupId', '=', id))
			for (const file of files) {
				await tx.mutate.file.update({ id: file.id, isDeleted: true })
			}

			// Delete its libraries whether or not the libraries flag is on: nothing restores a
			// deleted workspace, so nothing would remove them, or their items' objects, later.
			const libraries = await tx.run(zql.library.where('owningGroupId', '=', id))
			for (const library of libraries) await deleteLibrary(tx, library.id)

			await tx.mutate.group.update({ id: id, isDeleted: true })
			if (tx.location !== 'server') {
				await tx.mutate.group_user.delete({ userId, groupId: id })
			}
		},
		moveFileToWorkspace: async (
			tx: Tx,
			{ fileId, workspaceId }: { fileId: string; workspaceId: string }
		) => {
			assert(fileId, ZErrorCode.bad_request)
			assert(workspaceId, ZErrorCode.bad_request)

			const file = await tx.run(zql.file.where('id', '=', fileId).one())
			assert(file, ZErrorCode.bad_request)
			// a fresh group_file row would re-grant access to a trashed board, bringing its
			// comment notifications back for the target workspace
			assert(!file.isDeleted, ZErrorCode.bad_request)

			// No-op if file is already in the target workspace
			if (file.owningGroupId === workspaceId) return

			// User must be allowed to take the file out of its current workspace and
			// to add files to the destination workspace.
			const fromRole = await getRole(tx, userId, file.owningGroupId)
			assert(can(fromRole, 'removeFiles'), ZErrorCode.forbidden)
			const toRole = await getRole(tx, userId, workspaceId)
			assert(can(toRole, 'addFiles'), ZErrorCode.forbidden)

			// Remove file from current group association if it exists
			if (file.owningGroupId) {
				await tx.mutate.group_file.delete({ fileId, groupId: file.owningGroupId })
			}

			// Point the file at its new workspace
			await tx.mutate.file.update({
				id: fileId,
				owningGroupId: workspaceId,
				updatedAt: Date.now(),
			})
			await tx.mutate.group_file.insert({
				fileId,
				groupId: workspaceId,
				createdAt: Date.now(),
				updatedAt: Date.now(),
				index: null,
			})
		},
	} as const satisfies CustomMutatorDefs
	return mutators
}
