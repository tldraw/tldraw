import type { Transaction } from '@rocicorp/zero'
import { IndexKey, uniqueId } from '@tldraw/utils'
import { describe, expect, it, vi } from 'vitest'
import { MAX_NUMBER_OF_LIBRARIES, MAX_NUMBER_OF_LIBRARY_ITEMS } from './constants'
import { createMutators, MutatorOptions, parseFlags, userHasFlag } from './mutators'
import { FILE_PREFIX, PUBLISH_PREFIX } from './routes'
import {
	TlaLibrary,
	TlaLibraryItem,
	TlaComment,
	TlaFileLibrary,
	TlaCommentRead,
	TlaFile,
	TlaFileState,
	TlaGroup,
	TlaGroupFile,
	TlaGroupUser,
	TlaSchema,
	TlaUser,
} from './tlaSchema'
import { ZErrorCode } from './types'

// ---- helpers ----

function makeUser(overrides: Partial<TlaUser> & { id: string }): TlaUser {
	return {
		name: 'Test',
		email: 'test@test.com',
		avatar: '',
		color: '#000',
		exportFormat: 'png',
		exportTheme: 'auto',
		exportBackground: true,
		exportPadding: true,
		createdAt: 1,
		updatedAt: 1,
		flags: '',
		locale: null,
		animationSpeed: null,
		areKeyboardShortcutsEnabled: null,
		edgeScrollSpeed: null,
		colorScheme: null,
		isSnapMode: null,
		isWrapMode: null,
		isDynamicSizeMode: null,
		isPasteAtCursorMode: null,
		inputMode: null,
		enhancedA11yMode: null,
		isZoomDirectionInverted: null,
		showTooltips: null,
		allowAnalyticsCookie: null,
		...overrides,
	}
}

function makeComment(overrides: Partial<TlaComment> & { id: string; fileId: string }): TlaComment {
	return {
		threadId: 'thread-1',
		pageId: 'page:page',
		authorId: 'author-1',
		authorName: 'Author One',
		authorColor: '#EC5E41',
		authorAvatar: '',
		body: {},
		createdAt: 1,
		isDeleted: false,
		updatedAt: 1,
		...overrides,
	}
}

function makeFile(overrides: Partial<TlaFile> & { id: string }): TlaFile {
	return {
		name: 'Untitled',
		owningGroupId: null,
		ownerName: '',
		thumbnail: '',
		shared: false,
		sharedLinkType: 'edit',
		published: false,
		lastPublished: 0,
		publishedSlug: uniqueId(),
		createdAt: 1,
		updatedAt: 1,
		isEmpty: true,
		isDeleted: false,
		createSource: null,
		...overrides,
	}
}

function makeGroupUser(
	overrides: Partial<TlaGroupUser> & { userId: string; groupId: string }
): TlaGroupUser {
	return {
		createdAt: 1,
		updatedAt: 1,
		role: 'member',
		userName: 'Test',
		userColor: '#000',
		index: 'a1' as IndexKey,
		...overrides,
	}
}

function makeGroupFile(
	overrides: Partial<TlaGroupFile> & { fileId: string; groupId: string }
): TlaGroupFile {
	return {
		createdAt: 1,
		updatedAt: 1,
		index: null,
		...overrides,
	}
}

function makeGroup(overrides: Partial<TlaGroup> & { id: string }): TlaGroup {
	return {
		name: 'Test Group',
		inviteSecret: null,
		inviteLinkEnabled: true,
		isDeleted: false,
		createdAt: 1,
		updatedAt: 1,
		...overrides,
	}
}

function makeFileState(
	overrides: Partial<TlaFileState> & { userId: string; fileId: string }
): TlaFileState {
	return {
		firstVisitAt: null,
		lastEditAt: null,
		lastSessionState: null,
		lastVisitAt: null,
		...overrides,
	}
}

// Table storage keyed by table name
interface TableStore {
	user: TlaUser[]
	file: TlaFile[]
	file_state: TlaFileState[]
	group: TlaGroup[]
	group_user: TlaGroupUser[]
	group_file: TlaGroupFile[]
	comment: TlaComment[]
	comment_read: TlaCommentRead[]
	library: TlaLibrary[]
	library_item: TlaLibraryItem[]
	file_library: TlaFileLibrary[]
}

const TABLE_PKS: Record<keyof TableStore, string[]> = {
	user: ['id'],
	file: ['id'],
	file_state: ['userId', 'fileId'],
	group: ['id'],
	group_user: ['userId', 'groupId'],
	group_file: ['fileId', 'groupId'],
	comment: ['id'],
	comment_read: ['userId', 'commentId'],
	library: ['id'],
	library_item: ['id'],
	file_library: ['fileId', 'libraryId'],
}

function makeStore(tables: Partial<TableStore>): TableStore {
	return {
		user: [],
		file: [],
		file_state: [],
		group: [],
		group_user: [],
		group_file: [],
		comment: [],
		comment_read: [],
		library: [],
		library_item: [],
		file_library: [],
		...tables,
	}
}

/**
 * Build a mock Transaction that resolves zql builder queries against in-memory data.
 *
 * The `tx.run(query)` API passes an AST, but the builder stores filter info.
 * We intercept via Proxy so `.where()` chains build up predicates, and
 * `.one()` / the final run resolves them.
 *
 * This is a simplified mock — it handles the subset of queries used by mutators:
 *   zql.<table>.where(col, '=', val)...one()
 *   zql.<table>.where(col, '=', val)
 */
function createMockTx(
	store: TableStore,
	opts: { location: 'server' | 'client' } = { location: 'server' }
) {
	// Track mutations for assertions
	const mutations: Array<{ op: string; table: string; data: any }> = []

	function matchPk(table: keyof TableStore, row: any, data: any) {
		return TABLE_PKS[table].every((pk) => row[pk] === data[pk])
	}

	// The mutate object provides insert/update/upsert/delete for each table
	function makeTableMutator(tableName: keyof TableStore) {
		return {
			insert: async (data: any) => {
				mutations.push({ op: 'insert', table: tableName, data })
				;(store[tableName] as any[]).push({ ...data })
			},
			update: async (data: any) => {
				mutations.push({ op: 'update', table: tableName, data })
				const rows = store[tableName] as any[]
				const idx = rows.findIndex((r) => matchPk(tableName, r, data))
				if (idx >= 0) Object.assign(rows[idx], data)
			},
			upsert: async (data: any) => {
				mutations.push({ op: 'upsert', table: tableName, data })
				const rows = store[tableName] as any[]
				const idx = rows.findIndex((r) => matchPk(tableName, r, data))
				if (idx >= 0) {
					Object.assign(rows[idx], data)
				} else {
					rows.push({ ...data })
				}
			},
			delete: async (data: any) => {
				mutations.push({ op: 'delete', table: tableName, data })
				const rows = store[tableName] as any[]
				const idx = rows.findIndex((r) => matchPk(tableName, r, data))
				if (idx >= 0) rows.splice(idx, 1)
			},
		}
	}

	const mutate: any = {}
	for (const t of Object.keys(store) as (keyof TableStore)[]) {
		mutate[t] = makeTableMutator(t)
	}

	function applyCondition(rows: any[], cond: any): any[] {
		if (!cond) return rows
		if (cond.type === 'simple') {
			const field = cond.left?.name
			const val = cond.right?.value
			const op = cond.op
			return rows.filter((r) => {
				if (op === '=') return r[field] === val
				if (op === '!=') return r[field] !== val
				if (op === 'IN') return Array.isArray(val) && val.includes(r[field])
				return true
			})
		}
		if (cond.type === 'and') {
			let result = rows
			for (const sub of cond.conditions) {
				result = applyCondition(result, sub)
			}
			return result
		}
		if (cond.type === 'or') {
			const sets = cond.conditions.map((c: any) => applyCondition(rows, c))
			const merged = new Set<any>()
			for (const s of sets) for (const r of s) merged.add(r)
			return [...merged]
		}
		return rows
	}

	const tx = {
		location: opts.location,
		mutate,
		// tx.run(query) — the query is a builder that carries an AST.
		// We need to resolve it against our store.
		// The builder from createBuilder(schema) returns objects with .ast property.
		// We parse the AST to figure out which table + where clauses + one().
		run: async (query: any) => {
			// query is a Query object from createBuilder
			// It has a `.ast` property
			const ast = query.ast ?? query
			// Apply where conditions
			const rows = applyCondition([...store[ast.table as keyof TableStore]], ast.where)
			for (const [field, direction] of [...(ast.orderBy ?? [])].reverse()) {
				const sign = direction === 'desc' ? -1 : 1
				rows.sort((a, b) => (a[field] === b[field] ? 0 : a[field] < b[field] ? -sign : sign))
			}
			// If the query was `.one()`, return first or null
			return ast.limit === 1 ? (rows[0] ?? null) : rows
		},
		dbTransaction: {
			query: async (sql: string, params: unknown[]) => {
				const counted = sql.match(/^select count\(\*\) from "(\w+)" where "(\w+)" = \$1$/)
				if (counted) {
					const [, table, column] = counted
					const rows = store[table as keyof TableStore] as any[]
					return [{ count: String(rows.filter((r) => r[column] === params[0]).length) }]
				}
				// Handle the specific SQL for assertNotMaxFiles
				if (sql.includes('count(*)') && sql.includes('"file"')) {
					const userId = params[0]
					const count = store.file.filter((f) => !f.isDeleted && f.owningGroupId === userId).length
					return [{ count: String(count) }]
				}
				return []
			},
		},
	} as unknown as Transaction<TlaSchema>

	return { tx, mutations, store }
}

async function expectValid(fn: () => Promise<any>) {
	await expect(fn()).resolves.not.toThrow()
}

function expectForbidden(fn: () => Promise<any>) {
	return expect(fn()).rejects.toThrow(ZErrorCode.forbidden)
}

function expectBadRequest(fn: () => Promise<any>) {
	return expect(fn()).rejects.toThrow(ZErrorCode.bad_request)
}

// ---- tests ----

describe('parseFlags / userHasFlag', () => {
	it('parses comma-separated', () => {
		expect(parseFlags('flag_a,flag_b')).toEqual(['flag_a', 'flag_b'])
	})
	it('parses space-separated', () => {
		expect(parseFlags('flag_a flag_b')).toEqual(['flag_a', 'flag_b'])
	})
	it('handles null/undefined', () => {
		expect(parseFlags(null)).toEqual([])
		expect(parseFlags(undefined)).toEqual([])
	})
	it('userHasFlag checks presence', () => {
		expect(userHasFlag('flag_a', 'flag_a')).toBe(true)
		expect(userHasFlag('flag_b', 'flag_a')).toBe(false)
	})
})

describe('user mutations', () => {
	const userId = 'user_aaaa11112222bbbb'

	it('user can update own profile', async () => {
		const { tx } = createMockTx(
			makeStore({
				user: [makeUser({ id: userId })],
			})
		)
		const m = createMutators(userId)
		await expectValid(() => m.user.update(tx, { id: userId, name: 'New Name' }))
	})

	it('user cannot update another user', async () => {
		const otherId = 'user_other1234567890'
		const { tx } = createMockTx(
			makeStore({
				user: [makeUser({ id: userId }), makeUser({ id: otherId })],
			})
		)
		const m = createMutators(userId)
		await expectForbidden(() => m.user.update(tx, { id: otherId, name: 'Hacked' }))
	})

	it('cannot change immutable field (email)', async () => {
		const { tx } = createMockTx(
			makeStore({
				user: [makeUser({ id: userId })],
			})
		)
		const m = createMutators(userId)
		await expectForbidden(() => m.user.update(tx, { id: userId, email: 'evil@evil.com' }))
	})

	it('user can change own flags field', async () => {
		const { tx } = createMockTx(
			makeStore({
				user: [makeUser({ id: userId })],
			})
		)
		const m = createMutators(userId)
		// flags is NOT in immutableColumns.user, so this should succeed
		await expectValid(() => m.user.update(tx, { id: userId, flags: 'example_flag' }))
	})
})

describe('updateUserPreferences', () => {
	const userId = 'user_aaaa11112222bbbb'

	function setup() {
		const { tx, mutations } = createMockTx(makeStore({ user: [makeUser({ id: userId })] }))
		return { tx, mutations, m: createMutators(userId) }
	}

	it('sets the caller’s own preferences, on their own row', async () => {
		const { tx, mutations, m } = setup()
		await expectValid(() =>
			m.updateUserPreferences(tx, { isSnapMode: true, inputMode: 'mouse', animationSpeed: 0 })
		)
		expect(mutations).toEqual([
			{
				op: 'update',
				table: 'user',
				data: { id: userId, isSnapMode: true, inputMode: 'mouse', animationSpeed: 0 },
			},
		])
	})

	it('accepts null, which unsets a preference', async () => {
		const { tx, m } = setup()
		await expectValid(() => m.updateUserPreferences(tx, { isSnapMode: null as any }))
	})

	it('refuses the rest of the user row, the theme and the name', async () => {
		const { tx, m } = setup()
		for (const change of [
			{ name: 'Hacked' },
			{ colorScheme: 'dark' },
			{ flags: 'example_flag' },
			{ email: 'evil@evil.com' },
			{ id: 'user_other1234567890' },
			{ toString: 'x' },
		]) {
			await expectForbidden(() => m.updateUserPreferences(tx, change as any))
		}
	})

	it('refuses a value of the wrong type', async () => {
		const { tx, m } = setup()
		await expectBadRequest(() => m.updateUserPreferences(tx, { isSnapMode: 'yes' as any }))
		await expectBadRequest(() => m.updateUserPreferences(tx, { inputMode: 'pen' as any }))
		await expectBadRequest(() => m.updateUserPreferences(tx, { animationSpeed: Infinity }))
		// The color column is required, so it cannot be unset.
		await expectBadRequest(() => m.updateUserPreferences(tx, { color: null as any }))
	})
})

describe('file mutations', () => {
	const userId = 'user_aaaa11112222bbbb'
	const groupId = 'group_aaa11112222bbb'

	function baseStore() {
		return makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: groupId })],
			group_user: [makeGroupUser({ userId, groupId, role: 'member' })],
		})
	}

	it('workspace member can update file', async () => {
		const s = baseStore()
		const f = makeFile({ id: 'file_aaaa11112222bbbb', owningGroupId: groupId })
		s.file.push(f)
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectValid(() => m.file.update(tx, { id: f.id, name: 'Renamed' }))
	})

	it('shared user without workspace membership cannot update file', async () => {
		const otherId = 'user_other1234567890'
		const s = baseStore()
		const f = makeFile({
			id: 'file_aaaa11112222bbbb',
			owningGroupId: groupId,
			shared: true,
		})
		s.file.push(f)
		// otherId is NOT in the group
		const { tx } = createMockTx(s)
		const m = createMutators(otherId)
		await expectForbidden(() => m.file.update(tx, { id: f.id, name: 'Hacked' }))
	})

	it('cannot change immutable field (owningGroupId)', async () => {
		const s = baseStore()
		const f = makeFile({ id: 'file_aaaa11112222bbbb', owningGroupId: groupId })
		s.file.push(f)
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() =>
			m.file.update(tx, { id: f.id, owningGroupId: 'evil_group_1234567' })
		)
	})

	it('cannot change immutable field (isDeleted)', async () => {
		const s = baseStore()
		const f = makeFile({ id: 'file_aaaa11112222bbbb', owningGroupId: groupId })
		s.file.push(f)
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() => m.file.update(tx, { id: f.id, isDeleted: true }))
	})

	it('unrelated user cannot update file', async () => {
		const strangerId = 'user_stranger12345678'
		const s = baseStore()
		const f = makeFile({ id: 'file_aaaa11112222bbbb', owningGroupId: groupId, shared: false })
		s.file.push(f)
		const { tx } = createMockTx(s)
		const m = createMutators(strangerId)
		await expectForbidden(() => m.file.update(tx, { id: f.id, name: 'Nope' }))
	})
})

describe('file creation', () => {
	const userId = 'user_aaaa11112222bbbb'
	const groupId = 'group_aaa11112222bbb'

	it('migrated user can create file in own workspace', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: groupId })],
			group_user: [makeGroupUser({ userId, groupId })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectValid(() =>
			m.createFile(tx, {
				fileId: 'file_aaaa11112222bbbb',
				workspaceId: groupId,
				name: 'New File',
				time: Date.now(),
				createSource: null,
			})
		)
	})

	it('migrated user cannot create file in another workspace', async () => {
		const otherGroup = 'group_other123456789'
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: groupId }), makeGroup({ id: otherGroup })],
			group_user: [makeGroupUser({ userId, groupId })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() =>
			m.createFile(tx, {
				fileId: 'file_aaaa11112222bbbb',
				workspaceId: otherGroup,
				name: 'Nope',
				time: Date.now(),
				createSource: null,
			})
		)
	})

	it('migrated user can create file in their home workspace without a group_user row', async () => {
		// The home workspace (id === userId) is implicitly owned, so it may have no
		// group_user row. createFile must still allow it — otherwise an empty home is
		// un-switchable, since selecting it creates-then-opens a file. Regression test:
		// authorize via getRole (home => owner), not a raw group_user lookup.
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: userId })],
			group_user: [], // no explicit home membership row
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectValid(() =>
			m.createFile(tx, {
				fileId: 'file_aaaa11112222bbbb',
				workspaceId: userId, // home workspace
				name: 'New File',
				time: Date.now(),
				createSource: null,
			})
		)
	})
})

describe('file_state mutations', () => {
	const userId = 'user_aaaa11112222bbbb'
	const groupId = 'group_aaa11112222bbb'
	const fileId = 'file_aaaa11112222bbbb'

	it('user can update own file_state', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: fileId, owningGroupId: groupId, shared: true })],
			file_state: [makeFileState({ userId, fileId })],
			group: [makeGroup({ id: groupId })],
			group_user: [makeGroupUser({ userId, groupId })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectValid(() => m.file_state.update(tx, { userId, fileId, lastVisitAt: Date.now() }))
	})

	it("user cannot update another user's file_state", async () => {
		const otherId = 'user_other1234567890'
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: fileId, owningGroupId: groupId })],
			file_state: [makeFileState({ userId: otherId, fileId })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() =>
			m.file_state.update(tx, { userId: otherId, fileId, lastVisitAt: Date.now() })
		)
	})

	it('server cannot update file_state for inaccessible file', async () => {
		const inaccessibleFile = makeFile({
			id: 'file_inaccessible12345',
			owningGroupId: groupId,
			shared: false,
		})
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [inaccessibleFile],
			file_state: [makeFileState({ userId, fileId: inaccessibleFile.id })],
			group: [makeGroup({ id: groupId })],
			group_user: [], // userId NOT a member
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await expectForbidden(() =>
			m.file_state.update(tx, { userId, fileId: inaccessibleFile.id, lastVisitAt: Date.now() })
		)
	})
})

describe('onEnterFile', () => {
	const userId = 'user_aaaa11112222bbbb'
	const groupId = 'group_aaa11112222bbb'
	const fileId = 'file_aaaa11112222bbbb'

	it('user with access can enter file', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: fileId, owningGroupId: groupId })],
			group: [makeGroup({ id: groupId })],
			group_user: [makeGroupUser({ userId, groupId })],
			group_file: [makeGroupFile({ fileId, groupId })],
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await m.onEnterFile(tx, { fileId, time: Date.now() })
		// file_state should be upserted
		expect(s.file_state.length).toBe(1)
	})

	it('user without access cannot enter file', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: fileId, owningGroupId: groupId, shared: false })],
			group: [makeGroup({ id: groupId })],
			group_user: [], // not a member
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await expectForbidden(() => m.onEnterFile(tx, { fileId, time: Date.now() }))
	})

	it('entering file already in workspace does not create duplicate group_file', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: fileId, owningGroupId: groupId, shared: true })],
			group: [makeGroup({ id: groupId })],
			group_user: [makeGroupUser({ userId, groupId })],
			group_file: [makeGroupFile({ fileId, groupId })],
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await m.onEnterFile(tx, { fileId, time: Date.now() })
		// Should NOT create a new group_file since it's already in user's group
		expect(s.group_file.length).toBe(1)
	})

	it("mirrors another group's shared file into home as a guest file", async () => {
		// Opening a shared file owned by a group the user is NOT a member of links it into
		// their home group, which is what surfaces it as a "guest file" in the sidebar.
		const otherGroup = 'group_other123456789'
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: fileId, owningGroupId: otherGroup, shared: true })],
			group: [makeGroup({ id: userId }), makeGroup({ id: otherGroup })],
			group_user: [makeGroupUser({ userId, groupId: userId, role: 'owner' })], // home only
			group_file: [makeGroupFile({ fileId, groupId: otherGroup })],
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await m.onEnterFile(tx, { fileId, time: Date.now() })
		expect(s.group_file.some((gf) => gf.groupId === userId)).toBe(true)
	})

	it('does not mirror a file the user already has via a group they belong to', async () => {
		const workspaceId = 'group_workspace1234ab'
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: fileId, owningGroupId: workspaceId, shared: true })],
			group: [makeGroup({ id: userId }), makeGroup({ id: workspaceId })],
			group_user: [
				makeGroupUser({ userId, groupId: userId, role: 'owner' }),
				makeGroupUser({ userId, groupId: workspaceId, role: 'member' }),
			],
			group_file: [makeGroupFile({ fileId, groupId: workspaceId })],
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await m.onEnterFile(tx, { fileId, time: Date.now() })
		expect(s.group_file.some((gf) => gf.groupId === userId)).toBe(false)
	})

	it('mirrors a shared file into home even when a mislinked group_file row points at one of my workspaces', async () => {
		// Regression: a leftover "link" group_file row (from the removed drag-to-link feature)
		// puts the file in a workspace the user belongs to WITHOUT that workspace owning it.
		// The sidebar only lists a non-home workspace's file when it owns it, so this row shows
		// the file nowhere. Entering the file must still create the home link so it's visible.
		const ownerHome = 'user_fileowner1234567'
		const workspaceB = 'group_workspaceB12345'
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: fileId, owningGroupId: ownerHome, shared: true })],
			group: [
				makeGroup({ id: userId }),
				makeGroup({ id: workspaceB }),
				makeGroup({ id: ownerHome }),
			],
			group_user: [
				makeGroupUser({ userId, groupId: userId, role: 'owner' }),
				makeGroupUser({ userId, groupId: workspaceB, role: 'member' }),
			],
			// mislinked row: workspaceB does not own the file (owningGroupId is ownerHome)
			group_file: [makeGroupFile({ fileId, groupId: workspaceB })],
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await m.onEnterFile(tx, { fileId, time: Date.now() })
		expect(s.group_file.some((gf) => gf.groupId === userId)).toBe(true)
	})

	it('mirrors a group-less (legacy) file into home so it stays findable', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: fileId, owningGroupId: null, shared: true })],
			file_state: [],
			group: [makeGroup({ id: userId })],
			group_user: [makeGroupUser({ userId, groupId: userId, role: 'owner' })],
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await m.onEnterFile(tx, { fileId, time: Date.now() })
		expect(s.group_file.some((gf) => gf.groupId === userId)).toBe(true)
	})
})

describe('workspace mutations', () => {
	const userId = 'user_aaaa11112222bbbb'

	it('migrated user can create workspace', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		const groupId = 'group_new123456789ab'
		await m.createWorkspace(tx, { id: groupId, name: 'My Group' })
		expect(s.group.length).toBe(1)
		expect(s.group_user.length).toBe(1)
		expect(s.group_user[0]?.role).toBe('owner')
	})

	it('cannot create workspace with an empty name', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		const groupId = 'group_new123456789ab'
		await expectBadRequest(() => m.createWorkspace(tx, { id: groupId, name: '   ' }))
		expect(s.group.length).toBe(0)
	})

	describe('cannot take over an existing id', () => {
		const victimId = 'user_victim123456789'
		const groupId = 'group_aaa11112222bbb'

		async function expectNoTakeover(s: ReturnType<typeof makeStore>, id: string) {
			const groupUsersBefore = [...s.group_user]
			const { tx } = createMockTx(s)
			await expectForbidden(() => createMutators(userId).createWorkspace(tx, { id, name: 'Mine' }))
			expect(s.group_user).toEqual(groupUsersBefore)
		}

		it("another user's workspace", async () => {
			await expectNoTakeover(
				makeStore({
					user: [makeUser({ id: userId }), makeUser({ id: victimId })],
					group: [makeGroup({ id: groupId })],
					group_user: [makeGroupUser({ userId: victimId, groupId, role: 'owner' })],
				}),
				groupId
			)
		})

		it('a deleted workspace', async () => {
			await expectNoTakeover(
				makeStore({
					user: [makeUser({ id: userId })],
					group: [makeGroup({ id: groupId, isDeleted: true })],
				}),
				groupId
			)
		})

		it("another user's home workspace", async () => {
			// No 'user_' prefix and no group row, so only the user-id check can reject it.
			const homeId = 'victimhome1234567890'
			await expectNoTakeover(
				makeStore({ user: [makeUser({ id: userId }), makeUser({ id: homeId })] }),
				homeId
			)
		})

		it("a user's home id before their user row exists", async () => {
			await expectNoTakeover(makeStore({ user: [makeUser({ id: userId })] }), victimId)
		})
	})

	it('owner can update workspace name', async () => {
		const groupId = 'group_aaa11112222bbb'
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: groupId })],
			group_user: [makeGroupUser({ userId, groupId, role: 'owner' })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectValid(() => m.updateWorkspace(tx, { id: groupId, name: 'Renamed' }))
	})

	it('member cannot update workspace name', async () => {
		const groupId = 'group_aaa11112222bbb'
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: groupId })],
			group_user: [makeGroupUser({ userId, groupId, role: 'member' })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() => m.updateWorkspace(tx, { id: groupId, name: 'Renamed' }))
	})

	it('owner can delete workspace', async () => {
		const groupId = 'group_aaa11112222bbb'
		const fileId = 'file_aaaa11112222bbbb'
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: fileId, owningGroupId: groupId })],
			group: [makeGroup({ id: groupId })],
			group_user: [makeGroupUser({ userId, groupId, role: 'owner' })],
			group_file: [makeGroupFile({ fileId, groupId })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await m.deleteWorkspace(tx, { id: groupId })
		expect(s.group[0]?.isDeleted).toBe(true)
		expect(s.file[0]?.isDeleted).toBe(true)
		expect(s.group_file.length).toBe(0)
	})

	it('non-owner cannot delete workspace', async () => {
		const groupId = 'group_aaa11112222bbb'
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: groupId })],
			group_user: [makeGroupUser({ userId, groupId, role: 'member' })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() => m.deleteWorkspace(tx, { id: groupId }))
	})
})

describe('membership', () => {
	const userId = 'user_aaaa11112222bbbb'
	const groupId = 'group_aaa11112222bbb'
	const memberId = 'user_member12345678ab'

	it('owner can set member roles', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: groupId })],
			group_user: [
				makeGroupUser({ userId, groupId, role: 'owner' }),
				makeGroupUser({ userId: memberId, groupId, role: 'member' }),
			],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await m.setWorkspaceMemberRole(tx, {
			workspaceId: groupId,
			targetUserId: memberId,
			role: 'owner',
		})
		expect(s.group_user.find((gu) => gu.userId === memberId)?.role).toBe('owner')
	})

	it('member cannot set member roles', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: groupId })],
			group_user: [
				makeGroupUser({ userId, groupId, role: 'member' }),
				makeGroupUser({ userId: memberId, groupId, role: 'member' }),
			],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() =>
			m.setWorkspaceMemberRole(tx, { workspaceId: groupId, targetUserId: memberId, role: 'owner' })
		)
	})

	it('cannot demote last owner to member', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: groupId })],
			group_user: [
				makeGroupUser({ userId, groupId, role: 'owner' }),
				makeGroupUser({ userId: memberId, groupId, role: 'member' }),
			],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() =>
			m.setWorkspaceMemberRole(tx, { workspaceId: groupId, targetUserId: userId, role: 'member' })
		)
	})

	it('last owner cannot leave workspace', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: groupId })],
			group_user: [makeGroupUser({ userId, groupId, role: 'owner' })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() => m.leaveWorkspace(tx, { workspaceId: groupId }))
	})

	it('non-owner member can leave workspace', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: groupId })],
			group_user: [
				makeGroupUser({ userId: 'user_owner12345678ab', groupId, role: 'owner' }),
				makeGroupUser({ userId, groupId, role: 'member' }),
			],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await m.leaveWorkspace(tx, { workspaceId: groupId })
		expect(s.group_user.find((gu) => gu.userId === userId)).toBeUndefined()
	})

	it('owner can remove a member', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: groupId })],
			group_user: [
				makeGroupUser({ userId, groupId, role: 'owner' }),
				makeGroupUser({ userId: memberId, groupId, role: 'member' }),
			],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await m.removeWorkspaceMember(tx, { workspaceId: groupId, targetUserId: memberId })
		expect(s.group_user.find((gu) => gu.userId === memberId)).toBeUndefined()
	})

	it('member cannot remove members', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: groupId })],
			group_user: [
				makeGroupUser({ userId, groupId, role: 'member' }),
				makeGroupUser({ userId: memberId, groupId, role: 'member' }),
			],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() =>
			m.removeWorkspaceMember(tx, { workspaceId: groupId, targetUserId: memberId })
		)
	})

	it('cannot remove the last owner', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: groupId })],
			group_user: [
				makeGroupUser({ userId, groupId, role: 'owner' }),
				makeGroupUser({ userId: memberId, groupId, role: 'member' }),
			],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() =>
			m.removeWorkspaceMember(tx, { workspaceId: groupId, targetUserId: userId })
		)
	})
})

describe('file operations across workspaces', () => {
	const userId = 'user_aaaa11112222bbbb'
	const groupA = 'group_aaa11112222bbb'
	const groupB = 'group_bbb11112222ccc'
	const fileId = 'file_aaaa11112222bbbb'

	it('member of both workspaces can move file between them', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: fileId, owningGroupId: groupA })],
			group: [makeGroup({ id: groupA }), makeGroup({ id: groupB })],
			group_user: [
				makeGroupUser({ userId, groupId: groupA }),
				makeGroupUser({ userId, groupId: groupB }),
			],
			group_file: [makeGroupFile({ fileId, groupId: groupA })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await m.moveFileToWorkspace(tx, { fileId, workspaceId: groupB })
		expect(s.file[0]?.owningGroupId).toBe(groupB)
	})

	it('cannot move a deleted file', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: fileId, owningGroupId: groupA, isDeleted: true })],
			group: [makeGroup({ id: groupA }), makeGroup({ id: groupB })],
			group_user: [
				makeGroupUser({ userId, groupId: groupA }),
				makeGroupUser({ userId, groupId: groupB }),
			],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectBadRequest(() => m.moveFileToWorkspace(tx, { fileId, workspaceId: groupB }))
		expect(s.group_file).toEqual([])
	})

	it('member of source workspace only cannot move file to other workspace', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: fileId, owningGroupId: groupA })],
			group: [makeGroup({ id: groupA }), makeGroup({ id: groupB })],
			group_user: [makeGroupUser({ userId, groupId: groupA })],
			group_file: [makeGroupFile({ fileId, groupId: groupA })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() => m.moveFileToWorkspace(tx, { fileId, workspaceId: groupB }))
	})

	it('member of target workspace only cannot move file from other workspace', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: fileId, owningGroupId: groupA })],
			group: [makeGroup({ id: groupA }), makeGroup({ id: groupB })],
			group_user: [makeGroupUser({ userId, groupId: groupB })],
			group_file: [makeGroupFile({ fileId, groupId: groupA })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() => m.moveFileToWorkspace(tx, { fileId, workspaceId: groupB }))
	})

	it('member can remove file from workspace', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: fileId, owningGroupId: groupA })],
			file_state: [makeFileState({ userId, fileId })],
			group: [makeGroup({ id: groupA })],
			group_user: [makeGroupUser({ userId, groupId: groupA, role: 'member' })],
			group_file: [makeGroupFile({ fileId, groupId: groupA })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await m.removeFileFromWorkspace(tx, { fileId, workspaceId: groupA })
		expect(s.file[0]?.isDeleted).toBe(true)
	})

	it('non-member cannot remove file from workspace', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: fileId, owningGroupId: groupA })],
			file_state: [makeFileState({ userId, fileId })],
			group: [makeGroup({ id: groupA })],
			group_file: [makeGroupFile({ fileId, groupId: groupA })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() => m.removeFileFromWorkspace(tx, { fileId, workspaceId: groupA }))
		expect(s.file[0]?.isDeleted).toBe(false)
	})

	it('removing a linked file deletes only the link, not the file', async () => {
		// the file is owned by workspace B but linked into workspace A
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: fileId, owningGroupId: groupB })],
			file_state: [makeFileState({ userId, fileId })],
			group: [makeGroup({ id: groupA }), makeGroup({ id: groupB })],
			group_user: [makeGroupUser({ userId, groupId: groupA, role: 'owner' })],
			group_file: [
				makeGroupFile({ fileId, groupId: groupA }),
				makeGroupFile({ fileId, groupId: groupB }),
			],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await m.removeFileFromWorkspace(tx, { fileId, workspaceId: groupA })
		expect(s.file[0]?.isDeleted).toBe(false)
		expect(s.group_file.some((gf) => gf.groupId === groupA)).toBe(false)
		expect(s.group_file.some((gf) => gf.groupId === groupB)).toBe(true)
	})

	it('pinning in a workspace computes the index against that workspace, not home', async () => {
		const otherFileId = 'file_bbbb11112222cccc'
		const homePinnedId = 'file_cccc11112222dddd'
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [
				makeFile({ id: fileId, owningGroupId: groupA }),
				makeFile({ id: otherFileId, owningGroupId: groupA }),
				makeFile({ id: homePinnedId, owningGroupId: userId }),
			],
			group: [makeGroup({ id: groupA }), makeGroup({ id: userId })],
			group_user: [
				makeGroupUser({ userId, groupId: groupA }),
				makeGroupUser({ userId, groupId: userId }),
			],
			group_file: [
				makeGroupFile({ fileId, groupId: groupA }),
				// an already-pinned sibling in the same workspace
				makeGroupFile({ fileId: otherFileId, groupId: groupA, index: 'a1' as IndexKey }),
				// a pinned file in the home workspace with the same index; it must not
				// influence (or collide with) the new pin's index
				makeGroupFile({ fileId: homePinnedId, groupId: userId, index: 'a1' as IndexKey }),
			],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await m.pinFile(tx, { fileId, workspaceId: groupA })

		const pinned = s.group_file.find((gf) => gf.fileId === fileId && gf.groupId === groupA)
		const sibling = s.group_file.find((gf) => gf.fileId === otherFileId && gf.groupId === groupA)
		expect(pinned?.index).toBeTruthy()
		// new pin goes above the workspace's existing pinned sibling
		expect(pinned!.index! < sibling!.index!).toBe(true)
	})
})

describe('home workspace special case', () => {
	const userId = 'user_aaaa11112222bbbb'

	it('home workspace shortcut passes membership check', async () => {
		// createFile with groupId === userId should pass the membership check
		// even without a group_user row, because of the userId === groupId shortcut
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: userId })],
			group_user: [makeGroupUser({ userId, groupId: userId, role: 'owner' })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		// This exercises the userId === groupId shortcut in assertUserIsGroupMember
		await expectValid(() =>
			m.createFile(tx, {
				fileId: 'file_home123456789ab',
				workspaceId: userId,
				name: 'Home file',
				time: Date.now(),
				createSource: null,
			})
		)
	})

	// The home workspace (group id === userId) can't be invited to, left, deleted,
	// or have its members managed. (It can be renamed.)
	function homeState(extra?: { secondOwnerId?: string }) {
		const group_user: TlaGroupUser[] = [makeGroupUser({ userId, groupId: userId, role: 'owner' })]
		const user = [makeUser({ id: userId })]
		if (extra?.secondOwnerId) {
			group_user.push(
				makeGroupUser({ userId: extra.secondOwnerId, groupId: userId, role: 'owner' })
			)
			user.push(makeUser({ id: extra.secondOwnerId }))
		}
		return makeStore({
			user,
			group: [makeGroup({ id: userId })],
			group_user,
		})
	}

	it('can rename home workspace', async () => {
		const { tx } = createMockTx(homeState())
		const m = createMutators(userId)
		await expectValid(() => m.updateWorkspace(tx, { id: userId, name: 'My Home' }))
	})

	it('cannot regenerate invite secret on home workspace', async () => {
		const { tx } = createMockTx(homeState(), { location: 'server' })
		const m = createMutators(userId)
		await expectForbidden(() => m.regenerateWorkspaceInviteSecret(tx, { id: userId }))
	})

	it('cannot delete home workspace', async () => {
		const { tx } = createMockTx(homeState())
		const m = createMutators(userId)
		await expectForbidden(() => m.deleteWorkspace(tx, { id: userId }))
	})

	it('cannot leave home workspace, even with another owner', async () => {
		// A second owner would normally allow leaving; the home guard blocks it anyway.
		const { tx } = createMockTx(homeState({ secondOwnerId: 'user_second12345678' }))
		const m = createMutators(userId)
		await expectForbidden(() => m.leaveWorkspace(tx, { workspaceId: userId }))
	})

	it('cannot change member roles in home workspace', async () => {
		const targetId = 'user_target123456789'
		const s = homeState()
		s.user.push(makeUser({ id: targetId }))
		s.group_user.push(makeGroupUser({ userId: targetId, groupId: userId, role: 'member' }))
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() =>
			m.setWorkspaceMemberRole(tx, { workspaceId: userId, targetUserId: targetId, role: 'owner' })
		)
	})

	it('cannot remove members from home workspace, even with another owner', async () => {
		const s = homeState({ secondOwnerId: 'user_second12345678' })
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() =>
			m.removeWorkspaceMember(tx, { workspaceId: userId, targetUserId: 'user_second12345678' })
		)
		expect(s.group_user.length).toBe(2)
	})
})

describe('regenerateWorkspaceInviteSecret', () => {
	const userId = 'user_aaaa11112222bbbb'
	const groupId = 'group_aaa11112222bbb'

	it('owner can regenerate invite secret', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: groupId, inviteSecret: 'old_secret_1234567' })],
			group_user: [makeGroupUser({ userId, groupId, role: 'owner' })],
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await m.regenerateWorkspaceInviteSecret(tx, { id: groupId })
		// inviteSecret should have changed
		expect(s.group[0]?.inviteSecret).not.toBe('old_secret_1234567')
	})

	it('member cannot regenerate invite secret', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: groupId, inviteSecret: 'old_secret_1234567' })],
			group_user: [makeGroupUser({ userId, groupId, role: 'member' })],
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await expectForbidden(() => m.regenerateWorkspaceInviteSecret(tx, { id: groupId }))
	})

	it('non-member cannot regenerate invite secret', async () => {
		const nonMemberId = 'user_nonmember123456'
		const s = makeStore({
			user: [makeUser({ id: nonMemberId })],
			group: [makeGroup({ id: groupId })],
			// No group_user for nonMemberId — not a member at all
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(nonMemberId)
		await expectForbidden(() => m.regenerateWorkspaceInviteSecret(tx, { id: groupId }))
	})
})

describe('setWorkspaceInviteLinkEnabled', () => {
	const userId = 'user_aaaa11112222bbbb'
	const groupId = 'group_aaa11112222bbb'

	it('owner can toggle the invite link', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: groupId, inviteLinkEnabled: true })],
			group_user: [makeGroupUser({ userId, groupId, role: 'owner' })],
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await m.setWorkspaceInviteLinkEnabled(tx, { id: groupId, enabled: false })
		expect(s.group[0]?.inviteLinkEnabled).toBe(false)
		await m.setWorkspaceInviteLinkEnabled(tx, { id: groupId, enabled: true })
		expect(s.group[0]?.inviteLinkEnabled).toBe(true)
	})

	it('member cannot toggle the invite link', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: groupId, inviteLinkEnabled: true })],
			group_user: [makeGroupUser({ userId, groupId, role: 'member' })],
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await expectForbidden(() =>
			m.setWorkspaceInviteLinkEnabled(tx, { id: groupId, enabled: false })
		)
	})
})

describe('immutable column bypass attempts', () => {
	const userId = 'user_aaaa11112222bbbb'
	const groupId = 'group_aaa11112222bbb'

	it('cannot change file.owningGroupId', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: 'file_aaaa11112222bbbb', owningGroupId: groupId })],
			group: [makeGroup({ id: groupId })],
			group_user: [makeGroupUser({ userId, groupId })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() =>
			m.file.update(tx, { id: 'file_aaaa11112222bbbb', owningGroupId: 'evil_group_12345' })
		)
	})

	it('cannot set isDeleted:true', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: 'file_aaaa11112222bbbb', owningGroupId: groupId })],
			group: [makeGroup({ id: groupId })],
			group_user: [makeGroupUser({ userId, groupId })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() => m.file.update(tx, { id: 'file_aaaa11112222bbbb', isDeleted: true }))
	})

	it('cannot set isDeleted:false (falsy value still blocked)', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: 'file_aaaa11112222bbbb', owningGroupId: groupId, isDeleted: false })],
			group: [makeGroup({ id: groupId })],
			group_user: [makeGroupUser({ userId, groupId })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() =>
			m.file.update(tx, { id: 'file_aaaa11112222bbbb', isDeleted: false })
		)
	})

	it('cannot update file_state for inaccessible file on server', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: 'file_secret12345678', owningGroupId: groupId, shared: false })],
			file_state: [makeFileState({ userId, fileId: 'file_secret12345678' })],
			group: [makeGroup({ id: groupId })],
			group_user: [], // not a member
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await expectForbidden(() =>
			m.file_state.update(tx, { userId, fileId: 'file_secret12345678', lastVisitAt: Date.now() })
		)
	})

	it('cannot change immutable file_state field (firstVisitAt)', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: 'file_aaaa11112222bbbb', owningGroupId: groupId })],
			file_state: [makeFileState({ userId, fileId: 'file_aaaa11112222bbbb', firstVisitAt: 1 })],
			group: [makeGroup({ id: groupId })],
			group_user: [makeGroupUser({ userId, groupId })],
		})
		const { tx } = createMockTx(s)
		const m = createMutators(userId)
		await expectForbidden(() =>
			m.file_state.update(tx, {
				userId,
				fileId: 'file_aaaa11112222bbbb',
				firstVisitAt: 999,
			})
		)
	})
})

describe('file access control logic', () => {
	const userId = 'user_aaaa11112222bbbb'
	const groupId = 'group_aaa11112222bbb'

	it('non-member can enter shared file (read access)', async () => {
		const otherId = 'user_other1234567890'
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: 'file_shared123456789', owningGroupId: groupId, shared: true })],
			group: [makeGroup({ id: groupId })],
			group_user: [makeGroupUser({ userId: otherId, groupId })],
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		// onEnterFile uses assertUserCanAccessFile (allowGuestAccess=true)
		await expectValid(() => m.onEnterFile(tx, { fileId: 'file_shared123456789', time: Date.now() }))
	})

	it('cannot enter deleted file', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [makeFile({ id: 'file_deleted1234567a', owningGroupId: groupId, isDeleted: true })],
			group: [makeGroup({ id: groupId })],
			group_user: [makeGroupUser({ userId, groupId })],
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await expectBadRequest(() =>
			m.onEnterFile(tx, { fileId: 'file_deleted1234567a', time: Date.now() })
		)
	})

	it('cannot enter file without owningGroupId', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			file: [
				makeFile({
					id: 'file_orphan12345678a',
					owningGroupId: null,
					shared: false,
				}),
			],
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await expectBadRequest(() =>
			m.onEnterFile(tx, { fileId: 'file_orphan12345678a', time: Date.now() })
		)
	})
})

describe('cross-user isolation', () => {
	const userA = 'user_aaaa11112222bbbb'
	const userB = 'user_bbbb22223333cccc'
	const groupA = 'group_aaa11112222bbb'

	it('user A files never accessible to unrelated user B', async () => {
		const s = makeStore({
			user: [makeUser({ id: userA }), makeUser({ id: userB })],
			file: [makeFile({ id: 'file_userA123456789a', owningGroupId: groupA, shared: false })],
			group: [makeGroup({ id: groupA })],
			group_user: [makeGroupUser({ userId: userA, groupId: groupA })],
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const mB = createMutators(userB)
		// User B cannot update A's file
		await expectForbidden(() => mB.file.update(tx, { id: 'file_userA123456789a', name: 'Stolen' }))
		// User B cannot enter A's file
		await expectForbidden(() =>
			mB.onEnterFile(tx, { fileId: 'file_userA123456789a', time: Date.now() })
		)
	})
})

describe('createFile from source (duplicate) access control', () => {
	const userId = 'user_aaaa11112222bbbb'
	const otherGroup = 'group_other123456789'
	const sourceId = 'file_source123456789'
	const newFileId = 'file_dup1234567890ab'

	// migrated user whose target group is their home group (groupId === userId)
	function baseStore(sourceFile: TlaFile) {
		return makeStore({
			user: [makeUser({ id: userId })],
			file: [sourceFile],
			group: [makeGroup({ id: userId }), makeGroup({ id: otherGroup })],
			group_user: [makeGroupUser({ userId, groupId: userId, role: 'owner' })],
		})
	}

	function duplicate(m: ReturnType<typeof createMutators>, tx: any, createSource: string | null) {
		return m.createFile(tx, {
			fileId: newFileId,
			workspaceId: userId,
			name: 'Copy',
			time: Date.now(),
			createSource,
		})
	}

	it('can duplicate a file shared with you', async () => {
		const s = baseStore(makeFile({ id: sourceId, owningGroupId: otherGroup, shared: true }))
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await expectValid(() => duplicate(m, tx, `${FILE_PREFIX}/${sourceId}`))
		expect(s.file.find((f) => f.id === newFileId)).toBeDefined()
	})

	it('can duplicate your own file', async () => {
		// source owned by the user's home group → accessible as a member
		const s = baseStore(makeFile({ id: sourceId, owningGroupId: userId, shared: false }))
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await expectValid(() => duplicate(m, tx, `${FILE_PREFIX}/${sourceId}`))
	})

	it('cannot duplicate a file you cannot access (e.g. access revoked, shared:false)', async () => {
		// the core bug: source no longer shared and user is not owner/member
		const s = baseStore(makeFile({ id: sourceId, owningGroupId: otherGroup, shared: false }))
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await expectForbidden(() => duplicate(m, tx, `${FILE_PREFIX}/${sourceId}`))
		// and no new file was created
		expect(s.file.find((f) => f.id === newFileId)).toBeUndefined()
	})

	it('cannot duplicate a file you only know the id of (source not present)', async () => {
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: userId })],
			group_user: [makeGroupUser({ userId, groupId: userId, role: 'owner' })],
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await expectBadRequest(() => duplicate(m, tx, `${FILE_PREFIX}/${sourceId}`))
	})

	it('does not gate non-file createSource prefixes (e.g. published)', async () => {
		// a published-doc copy uses a different prefix and must still work even
		// when there is no readable `file` row for the source id
		const s = makeStore({
			user: [makeUser({ id: userId })],
			group: [makeGroup({ id: userId })],
			group_user: [makeGroupUser({ userId, groupId: userId, role: 'owner' })],
		})
		const { tx } = createMockTx(s, { location: 'server' })
		const m = createMutators(userId)
		await expectValid(() => duplicate(m, tx, `${PUBLISH_PREFIX}/${sourceId}`))
	})
})

describe('file creation security', () => {
	const userId = 'user_aaaa11112222bbbb'

	it('file.insertWithFileState is not exposed as a callable mutator', () => {
		// It was demoted to a private helper so a client cannot insert an
		// arbitrary file row (with an attacker-controlled createSource) directly.
		const m = createMutators(userId)
		expect((m.file as Record<string, unknown>).insertWithFileState).toBeUndefined()
	})
})

describe('comment.markRead / comment.markUnread', () => {
	// owner1 owns file1; comment c1 by author-1 lives on file1
	function commentState(): TableStore {
		return makeStore({
			user: [makeUser({ id: 'owner1' }), makeUser({ id: 'other1' })],
			file: [makeFile({ id: 'file1', owningGroupId: 'owner1' })],
			comment: [makeComment({ id: 'c1', fileId: 'file1' })],
		})
	}

	it('markRead upserts a read row scoped to the calling user', async () => {
		const { tx, store } = createMockTx(commentState(), { location: 'server' })
		const mutators = createMutators('owner1')
		await mutators.comment.markRead(tx, { commentId: 'c1', readAt: Date.now() })
		expect(store.comment_read).toHaveLength(1)
		expect(store.comment_read[0]).toMatchObject({ userId: 'owner1', commentId: 'c1' })
	})

	it('markRead is idempotent and updates readAt', async () => {
		const { tx, store } = createMockTx(commentState(), { location: 'server' })
		const mutators = createMutators('owner1')
		const t1 = Date.now() - 1000
		const t2 = Date.now()
		await mutators.comment.markRead(tx, { commentId: 'c1', readAt: t1 })
		await mutators.comment.markRead(tx, { commentId: 'c1', readAt: t2 })
		expect(store.comment_read).toHaveLength(1)
		expect(store.comment_read[0].readAt).toBe(t2)
	})

	it('markRead clamps unreasonable timestamps to server time', async () => {
		const { tx, store } = createMockTx(commentState(), { location: 'server' })
		const mutators = createMutators('owner1')
		const before = Date.now()
		await mutators.comment.markRead(tx, { commentId: 'c1', readAt: before + 60_000 })
		expect(store.comment_read[0].readAt).toBeGreaterThanOrEqual(before)
		expect(store.comment_read[0].readAt).toBeLessThanOrEqual(Date.now())
	})

	it('markRead rejects forbidden when the user cannot access the file', async () => {
		const { tx } = createMockTx(commentState(), { location: 'server' })
		const mutators = createMutators('other1')
		await expectForbidden(() =>
			mutators.comment.markRead(tx, { commentId: 'c1', readAt: Date.now() })
		)
	})

	it('markRead rejects bad_request on a missing comment', async () => {
		const { tx } = createMockTx(commentState(), { location: 'server' })
		const mutators = createMutators('owner1')
		await expectBadRequest(() =>
			mutators.comment.markRead(tx, { commentId: 'nope', readAt: Date.now() })
		)
	})

	it('markRead skips the access check on the client', async () => {
		// optimistic client writes go through; the server re-run is authoritative
		const { tx, store } = createMockTx(commentState(), { location: 'client' })
		const mutators = createMutators('other1')
		await mutators.comment.markRead(tx, { commentId: 'c1', readAt: Date.now() })
		expect(store.comment_read).toHaveLength(1)
	})

	it('markUnread deletes the row and is a no-op when absent', async () => {
		const { tx, store } = createMockTx(commentState(), { location: 'server' })
		const mutators = createMutators('owner1')
		await mutators.comment.markRead(tx, { commentId: 'c1', readAt: Date.now() })
		await mutators.comment.markUnread(tx, { commentId: 'c1' })
		expect(store.comment_read).toHaveLength(0)
		await expectValid(() => mutators.comment.markUnread(tx, { commentId: 'c1' }))
	})

	it("markUnread only deletes the calling user's row", async () => {
		const s = commentState()
		s.comment_read.push({ userId: 'other1', commentId: 'c1', readAt: 5 })
		const { tx, store } = createMockTx(s, { location: 'server' })
		const mutators = createMutators('owner1')
		await mutators.comment.markRead(tx, { commentId: 'c1', readAt: Date.now() })
		await mutators.comment.markUnread(tx, { commentId: 'c1' })
		expect(store.comment_read).toEqual([{ userId: 'other1', commentId: 'c1', readAt: 5 }])
	})
})

describe('comment.markManyRead', () => {
	// owner1 owns file1 (comments c1, c2) and file2 (comment c3); other1 owns nothing
	function manyCommentState(): TableStore {
		return makeStore({
			user: [makeUser({ id: 'owner1' }), makeUser({ id: 'other1' })],
			file: [
				makeFile({ id: 'file1', owningGroupId: 'owner1' }),
				makeFile({ id: 'file2', owningGroupId: 'owner1' }),
			],
			comment: [
				makeComment({ id: 'c1', fileId: 'file1' }),
				makeComment({ id: 'c2', fileId: 'file1' }),
				makeComment({ id: 'c3', fileId: 'file2' }),
			],
		})
	}

	it('upserts one read row per comment, scoped to the calling user, across files', async () => {
		const { tx, store } = createMockTx(manyCommentState(), { location: 'server' })
		const mutators = createMutators('owner1')
		await mutators.comment.markManyRead(tx, { commentIds: ['c1', 'c2', 'c3'], readAt: Date.now() })
		expect(store.comment_read).toHaveLength(3)
		expect(store.comment_read.map((r) => r.commentId).sort()).toEqual(['c1', 'c2', 'c3'])
		expect(store.comment_read.every((r) => r.userId === 'owner1')).toBe(true)
	})

	it('dedupes repeated ids and is idempotent, updating readAt', async () => {
		const { tx, store } = createMockTx(manyCommentState(), { location: 'server' })
		const mutators = createMutators('owner1')
		const t1 = Date.now() - 1000
		const t2 = Date.now()
		await mutators.comment.markManyRead(tx, { commentIds: ['c1', 'c1', 'c2'], readAt: t1 })
		await mutators.comment.markManyRead(tx, { commentIds: ['c1', 'c2'], readAt: t2 })
		expect(store.comment_read).toHaveLength(2)
		expect(store.comment_read.every((r) => r.readAt === t2)).toBe(true)
	})

	it('clamps unreasonable timestamps to server time', async () => {
		const { tx, store } = createMockTx(manyCommentState(), { location: 'server' })
		const mutators = createMutators('owner1')
		const before = Date.now()
		await mutators.comment.markManyRead(tx, { commentIds: ['c1'], readAt: before + 60_000 })
		expect(store.comment_read[0].readAt).toBeGreaterThanOrEqual(before)
		expect(store.comment_read[0].readAt).toBeLessThanOrEqual(Date.now())
	})

	it('is a no-op on an empty batch', async () => {
		const { tx, store, mutations } = createMockTx(manyCommentState(), { location: 'server' })
		const mutators = createMutators('owner1')
		await mutators.comment.markManyRead(tx, { commentIds: [], readAt: Date.now() })
		expect(store.comment_read).toHaveLength(0)
		expect(mutations).toHaveLength(0)
	})

	it('rejects forbidden when the user cannot access an involved file', async () => {
		const { tx, store } = createMockTx(manyCommentState(), { location: 'server' })
		const mutators = createMutators('other1')
		await expectForbidden(() =>
			mutators.comment.markManyRead(tx, { commentIds: ['c1', 'c2'], readAt: Date.now() })
		)
		expect(store.comment_read).toHaveLength(0)
	})

	it('rejects bad_request when any comment is missing', async () => {
		const { tx, store } = createMockTx(manyCommentState(), { location: 'server' })
		const mutators = createMutators('owner1')
		await expectBadRequest(() =>
			mutators.comment.markManyRead(tx, { commentIds: ['c1', 'nope'], readAt: Date.now() })
		)
		expect(store.comment_read).toHaveLength(0)
	})

	it('skips the access check on the client', async () => {
		// optimistic client writes go through; the server re-run is authoritative
		const { tx, store } = createMockTx(manyCommentState(), { location: 'client' })
		const mutators = createMutators('other1')
		await mutators.comment.markManyRead(tx, { commentIds: ['c1', 'c2'], readAt: Date.now() })
		expect(store.comment_read).toHaveLength(2)
	})
})

describe('libraries', () => {
	const me = 'user_aaaa11112222bbbb'
	const other = 'user_cccc11112222dddd'
	const W = 'group_www11112222www' // a workspace I'm in
	const V = 'group_vvv11112222vvv' // another workspace I'm in
	const X = 'group_xxx11112222xxx' // a workspace I'm not in
	const libraryId = 'coll_aaaa11112222bbbb'

	const makeLibrary = (
		overrides: Partial<TlaLibrary> & { id: string; owningGroupId: string }
	): TlaLibrary => ({
		name: 'Shapes',
		createdBy: me,
		createdAt: 1,
		updatedAt: 1,
		meta: {},
		isDefault: false,
		fileCount: 0,
		itemCount: 0,
		...overrides,
	})
	const makeItem = (
		id: string,
		inLibrary: string,
		overrides: Partial<TlaLibraryItem> = {}
	): TlaLibraryItem => ({
		id,
		libraryId: inLibrary,
		index: 'a1',
		name: null,
		thumbnail: null,
		createdBy: me,
		createdAt: 1,
		updatedAt: 1,
		meta: {},
		...overrides,
	})

	function setup(
		tables: Partial<TableStore> = {},
		location: 'server' | 'client' = 'server',
		options: MutatorOptions = { isFeatureEnabled: async (flag) => flag === 'libraries' }
	) {
		const store = makeStore({
			user: [makeUser({ id: me }), makeUser({ id: other })],
			group: [makeGroup({ id: W }), makeGroup({ id: V }), makeGroup({ id: X })],
			group_user: [
				makeGroupUser({ userId: me, groupId: W, role: 'member' }),
				makeGroupUser({ userId: me, groupId: V, role: 'member' }),
				makeGroupUser({ userId: other, groupId: X, role: 'owner' }),
			],
			...tables,
		})
		const { tx, mutations } = createMockTx(store, { location })
		return { store, tx, mutations, mutators: createMutators(me, options) }
	}

	describe('the libraries flag', () => {
		const itemId = 'item_1111222233334444'
		const tables = {
			library: [makeLibrary({ id: libraryId, owningGroupId: W })],
			library_item: [makeItem(itemId, libraryId)],
		}
		const everyMutator = (
			mutators: ReturnType<typeof createMutators>,
			tx: Transaction<TlaSchema>
		) => [
			() =>
				mutators.library.create(tx, { id: 'coll_bbbb11112222cccc', name: 'x', owningGroupId: W }),
			() => mutators.library.rename(tx, { id: libraryId, name: 'x' }),
			() => mutators.library.delete(tx, { id: libraryId }),
			() => mutators.library_item.update(tx, { id: itemId, name: 'x' }),
			() => mutators.library_item.move(tx, { id: itemId, libraryId: 'coll_cccc11112222dddd' }),
			() => mutators.library_item.reorder(tx, { id: itemId, index: 'a5' }),
			() => mutators.library_item.delete(tx, { id: itemId }),
			() => mutators.library.ensureDefault(tx, { id: 'coll_dddd11112222eeee', name: 'x' }),
			() => mutators.file_library.add(tx, { fileId: 'file_a', libraryId }),
			() => mutators.file_library.remove(tx, { fileId: 'file_a', libraryId }),
		]

		it('refuses every library mutator on the server when the flag is off for me', async () => {
			const isFeatureEnabled = vi.fn(async () => false)
			const { store, tx, mutations, mutators } = setup(tables, 'server', { isFeatureEnabled })
			for (const mutate of everyMutator(mutators, tx)) await expectForbidden(mutate)
			expect(isFeatureEnabled).toHaveBeenCalledWith('libraries')
			expect(mutations).toEqual([])
			expect(store.library).toHaveLength(1)
			expect(store.library_item).toHaveLength(1)
		})

		it('refuses them on the server when nothing says whether the flag is on', async () => {
			const { tx, mutations, mutators } = setup(tables, 'server', {})
			for (const mutate of everyMutator(mutators, tx)) await expectForbidden(mutate)
			expect(mutations).toEqual([])
		})

		it("doesn't check the flag on the client", async () => {
			const isFeatureEnabled = vi.fn(async () => false)
			const { store, tx, mutators } = setup(tables, 'client', { isFeatureEnabled })
			await mutators.library.rename(tx, { id: libraryId, name: 'Icons' })
			await mutators.library_item.update(tx, { id: itemId, name: 'Button' })
			expect(store.library[0].name).toBe('Icons')
			expect(store.library_item[0].name).toBe('Button')
			expect(isFeatureEnabled).not.toHaveBeenCalled()
		})
	})

	describe('library.create', () => {
		it('creates a private library in my home workspace', async () => {
			const { store, tx, mutators } = setup()
			await mutators.library.create(tx, {
				id: libraryId,
				name: ' Shapes ',
				owningGroupId: me,
			})
			expect(store.library).toMatchObject([
				{ id: libraryId, name: 'Shapes', owningGroupId: me, createdBy: me, meta: {} },
			])
		})

		it('lets a member, not only an owner, create in a workspace', async () => {
			const { store, tx, mutators } = setup()
			await mutators.library.create(tx, {
				id: libraryId,
				name: 'Shapes',
				owningGroupId: W,
				meta: { packId: 'wireframing', packVersion: 1 },
			})
			expect(store.library[0]).toMatchObject({
				owningGroupId: W,
				meta: { packId: 'wireframing', packVersion: 1 },
			})
		})

		it("can't create in a workspace I'm not in, or in someone else's home", async () => {
			const { tx, mutators } = setup()
			await expectForbidden(() =>
				mutators.library.create(tx, { id: libraryId, name: 'Shapes', owningGroupId: X })
			)
			await expectForbidden(() =>
				mutators.library.create(tx, { id: libraryId, name: 'Shapes', owningGroupId: other })
			)
		})

		it('rejects a blank name, a bad id, a reused id and non-object meta', async () => {
			const { tx, mutators } = setup({
				library: [makeLibrary({ id: libraryId, owningGroupId: X })],
			})
			const create = (args: Partial<Parameters<typeof mutators.library.create>[1]>) =>
				mutators.library.create(tx, {
					id: 'coll_bbbb11112222cccc',
					name: 'Shapes',
					owningGroupId: W,
					...args,
				})
			await expectBadRequest(() => create({ name: '   ' }))
			await expectBadRequest(() => create({ id: 'short' }))
			await expectBadRequest(() => create({ id: libraryId }))
			await expectBadRequest(() => create({ meta: [] as any }))
		})
	})

	describe('library.rename / delete', () => {
		it('lets any member rename and delete, deleting the items too on the client', async () => {
			const { store, tx, mutators } = setup(
				{
					library: [makeLibrary({ id: libraryId, owningGroupId: W, createdBy: other })],
					library_item: [
						makeItem('item_1111222233334444', libraryId),
						makeItem('item_5555666677778888', 'coll_elsewhere0000000'),
					],
				},
				'client'
			)
			await mutators.library.rename(tx, { id: libraryId, name: 'Icons' })
			expect(store.library[0].name).toBe('Icons')
			await mutators.library.delete(tx, { id: libraryId })
			expect(store.library).toEqual([])
			expect(store.library_item.map((i) => i.id)).toEqual(['item_5555666677778888'])
		})

		it('deletes only the library on the server, where Postgres cascades to its items', async () => {
			const { tx, mutations, mutators } = setup({
				library: [makeLibrary({ id: libraryId, owningGroupId: W })],
				library_item: [makeItem('item_1111222233334444', libraryId)],
			})
			await mutators.library.delete(tx, { id: libraryId })
			expect(mutations).toEqual([{ op: 'delete', table: 'library', data: { id: libraryId } }])
		})

		it("removes a deleted library from the files it was added to in the client's store", async () => {
			const { store, tx, mutators } = setup(
				{
					library: [makeLibrary({ id: libraryId, owningGroupId: W })],
					file_library: [
						{ fileId: 'file_a', libraryId, addedBy: me, addedAt: 1, sortIndex: null },
						{
							fileId: 'file_a',
							libraryId: 'coll_elsewhere0000000',
							addedBy: me,
							addedAt: 1,
							sortIndex: null,
						},
					],
				},
				'client'
			)
			await mutators.library.delete(tx, { id: libraryId })
			expect(store.file_library.map((r) => r.libraryId)).toEqual(['coll_elsewhere0000000'])
		})

		it("can't rename or delete a library in a workspace I'm not in", async () => {
			const { store, tx, mutators } = setup({
				library: [makeLibrary({ id: libraryId, owningGroupId: X })],
			})
			await expectForbidden(() => mutators.library.rename(tx, { id: libraryId, name: 'Mine' }))
			await expectForbidden(() => mutators.library.delete(tx, { id: libraryId }))
			expect(store.library).toHaveLength(1)
		})

		it('never renames or deletes my default library', async () => {
			const { store, tx, mutators } = setup({
				library: [makeLibrary({ id: libraryId, owningGroupId: me, isDefault: true })],
			})
			const { name } = store.library[0]
			await expectForbidden(() =>
				mutators.library.rename(tx, { id: libraryId, name: 'Everything' })
			)
			expect(store.library[0].name).toBe(name)
			await expectForbidden(() => mutators.library.delete(tx, { id: libraryId }))
			expect(store.library).toHaveLength(1)
		})

		it("can't touch another user's private libraries", async () => {
			const { tx, mutators } = setup({
				library: [makeLibrary({ id: libraryId, owningGroupId: other })],
			})
			await expectForbidden(() => mutators.library.rename(tx, { id: libraryId, name: 'Mine' }))
		})
	})

	describe('deleteWorkspace', () => {
		const ownedW = (location: 'server' | 'client', flag = true) =>
			setup(
				{
					group_user: [
						makeGroupUser({ userId: me, groupId: W, role: 'owner' }),
						makeGroupUser({ userId: me, groupId: V, role: 'member' }),
					],
					library: [
						makeLibrary({ id: libraryId, owningGroupId: W }),
						makeLibrary({ id: 'coll_vvvv11112222vvvv', owningGroupId: V }),
					],
					library_item: [
						makeItem('item_1111222233334444', libraryId),
						makeItem('item_5555666677778888', 'coll_vvvv11112222vvvv'),
					],
				},
				location,
				{ isFeatureEnabled: async () => flag }
			)

		it("deletes the workspace's libraries on the server, leaving their items to the cascade", async () => {
			const { store, tx, mutations, mutators } = ownedW('server')
			await mutators.deleteWorkspace(tx, { id: W })
			expect(mutations).toContainEqual({ op: 'delete', table: 'library', data: { id: libraryId } })
			expect(mutations.filter((m) => m.table === 'library_item')).toEqual([])
			expect(store.library.map((l) => l.id)).toEqual(['coll_vvvv11112222vvvv'])
		})

		it("deletes them, and their items, from a client's local store", async () => {
			const { store, tx, mutators } = ownedW('client')
			await mutators.deleteWorkspace(tx, { id: W })
			expect(store.library.map((l) => l.id)).toEqual(['coll_vvvv11112222vvvv'])
			expect(store.library_item.map((i) => i.id)).toEqual(['item_5555666677778888'])
		})

		it('deletes them when the libraries flag is off for me', async () => {
			const { store, tx, mutators } = ownedW('server', false)
			await mutators.deleteWorkspace(tx, { id: W })
			expect(store.library.map((l) => l.id)).toEqual(['coll_vvvv11112222vvvv'])
		})
	})

	describe('library_item', () => {
		const itemId = 'item_1111222233334444'
		const otherLibrary = 'coll_cccc11112222dddd'

		it('lets a member rename, move and delete items', async () => {
			const { store, tx, mutators } = setup({
				library: [
					makeLibrary({ id: libraryId, owningGroupId: W }),
					makeLibrary({ id: otherLibrary, owningGroupId: me }),
				],
				library_item: [makeItem(itemId, libraryId)],
			})
			await mutators.library_item.update(tx, { id: itemId, name: 'Button' })
			expect(store.library_item[0].name).toBe('Button')
			await mutators.library_item.move(tx, { id: itemId, libraryId: otherLibrary })
			expect(store.library_item[0].libraryId).toBe(otherLibrary)
			await mutators.library_item.delete(tx, { id: itemId })
			expect(store.library_item).toEqual([])
		})

		it('puts a moved item after the items of the library it moves to', async () => {
			const { store, tx, mutators } = setup({
				library: [
					makeLibrary({ id: libraryId, owningGroupId: W }),
					makeLibrary({ id: otherLibrary, owningGroupId: me }),
				],
				library_item: [
					makeItem(itemId, libraryId, { index: 'a1' }),
					makeItem('item_aaaa000011112222', otherLibrary, { index: 'a3' }),
					makeItem('item_bbbb000011112222', otherLibrary, { index: 'a7' }),
				],
			})
			await mutators.library_item.move(tx, { id: itemId, libraryId: otherLibrary })
			expect(store.library_item[0]).toMatchObject({ libraryId: otherLibrary, index: 'a8' })
		})

		describe('on a pack copy', () => {
			const packCopy = (id: string) =>
				makeLibrary({ id, owningGroupId: W, meta: { packId: 'math', packVersion: 2 } })
			const changes: [string, (m: ReturnType<typeof setup>) => Promise<void>][] = [
				[
					'renaming an item',
					(m) => m.mutators.library_item.update(m.tx, { id: itemId, name: 'x' }),
				],
				[
					"changing an item's meta",
					(m) => m.mutators.library_item.update(m.tx, { id: itemId, meta: { starred: true } }),
				],
				['deleting an item', (m) => m.mutators.library_item.delete(m.tx, { id: itemId })],
				[
					'reordering an item',
					(m) => m.mutators.library_item.reorder(m.tx, { id: itemId, index: 'a5' }),
				],
				[
					'renaming the library',
					(m) => m.mutators.library.rename(m.tx, { id: libraryId, name: 'x' }),
				],
			]

			it.each(changes)('%s makes it an ordinary library', async (_, change) => {
				const m = setup({
					library: [packCopy(libraryId)],
					library_item: [makeItem(itemId, libraryId)],
				})
				await change(m)
				expect(m.store.library[0].meta).toEqual({ packVersion: 2 })
			})

			it('moving an item between two copies makes both ordinary libraries', async () => {
				const m = setup({
					library: [packCopy(libraryId), packCopy(otherLibrary)],
					library_item: [makeItem(itemId, libraryId)],
				})
				await m.mutators.library_item.move(m.tx, { id: itemId, libraryId: otherLibrary })
				expect(m.store.library.map((l) => l.meta)).toEqual([{ packVersion: 2 }, { packVersion: 2 }])
			})
		})

		it('updates an item’s name, its meta, or both, merging meta key by key', async () => {
			const { store, tx, mutators } = setup({
				library: [makeLibrary({ id: libraryId, owningGroupId: W })],
				library_item: [
					makeItem(itemId, libraryId, { name: 'Card', meta: { category: 'Cards', tags: ['a'] } }),
				],
			})
			await mutators.library_item.update(tx, { id: itemId, meta: { tags: ['b'], starred: true } })
			expect(store.library_item[0]).toMatchObject({
				name: 'Card',
				meta: { category: 'Cards', tags: ['b'], starred: true },
			})
			await mutators.library_item.update(tx, { id: itemId, name: '  Button  ' })
			expect(store.library_item[0]).toMatchObject({
				name: 'Button',
				meta: { category: 'Cards', tags: ['b'], starred: true },
			})
			await mutators.library_item.update(tx, {
				id: itemId,
				name: 'Header',
				meta: { category: null },
			})
			expect(store.library_item[0]).toMatchObject({
				name: 'Header',
				meta: { category: null, tags: ['b'], starred: true },
			})
		})

		it('refuses a blank name, non-object meta and meta that grows too large', async () => {
			const { store, tx, mutators } = setup({
				library: [makeLibrary({ id: libraryId, owningGroupId: W })],
				library_item: [
					makeItem(itemId, libraryId, { name: 'Card', meta: { big: 'x'.repeat(4000) } }),
				],
			})
			const update = (args: Partial<Parameters<typeof mutators.library_item.update>[1]>) =>
				mutators.library_item.update(tx, { id: itemId, ...args })
			await expectBadRequest(() => update({ name: '   ' }))
			await expectBadRequest(() => update({ meta: [] as any }))
			await expectBadRequest(() => update({ meta: 'tags' as any }))
			await expectBadRequest(() => update({ meta: { more: 'y'.repeat(200) } }))
			expect(store.library_item[0]).toMatchObject({
				name: 'Card',
				meta: { big: 'x'.repeat(4000) },
			})
		})

		it("can't change items in a workspace I'm not in", async () => {
			const { store, tx, mutators } = setup({
				library: [makeLibrary({ id: libraryId, owningGroupId: X })],
				library_item: [makeItem(itemId, libraryId)],
			})
			await expectForbidden(() => mutators.library_item.update(tx, { id: itemId, name: 'x' }))
			await expectForbidden(() =>
				mutators.library_item.update(tx, { id: itemId, meta: { starred: true } })
			)
			await expectForbidden(() => mutators.library_item.delete(tx, { id: itemId }))
			expect(store.library_item).toHaveLength(1)
		})

		it("can't move an item into, or out of, a library in a workspace I'm not in", async () => {
			const { store, tx, mutators } = setup({
				library: [
					makeLibrary({ id: libraryId, owningGroupId: W }),
					makeLibrary({ id: otherLibrary, owningGroupId: X }),
				],
				library_item: [
					makeItem(itemId, libraryId),
					makeItem('item_x000111122223333', otherLibrary),
				],
			})
			await expectForbidden(() =>
				mutators.library_item.move(tx, { id: itemId, libraryId: otherLibrary })
			)
			await expectForbidden(() =>
				mutators.library_item.move(tx, { id: 'item_x000111122223333', libraryId })
			)
			expect(store.library_item.map((i) => i.libraryId)).toEqual([libraryId, otherLibrary])
		})

		it('reorders an item by giving it a new index', async () => {
			const { store, tx, mutators } = setup({
				library: [makeLibrary({ id: libraryId, owningGroupId: W })],
				library_item: [makeItem(itemId, libraryId, { index: 'a1' })],
			})
			await mutators.library_item.reorder(tx, { id: itemId, index: 'a0V' })
			expect(store.library_item[0].index).toBe('a0V')
		})

		it('refuses an index another item in the library has', async () => {
			const { store, tx, mutators } = setup({
				library: [makeLibrary({ id: libraryId, owningGroupId: W })],
				library_item: [
					makeItem(itemId, libraryId, { index: 'a1' }),
					makeItem('item_aaaa000011112222', libraryId, { index: 'a2' }),
				],
			})
			await expectBadRequest(() => mutators.library_item.reorder(tx, { id: itemId, index: 'a2' }))
			await mutators.library_item.reorder(tx, { id: itemId, index: 'a1' })
			expect(store.library_item.map((i) => i.index)).toEqual(['a1', 'a2'])
		})

		it("refuses an index that isn't one, and an item in a workspace I'm not in", async () => {
			const { store, tx, mutators } = setup({
				library: [
					makeLibrary({ id: libraryId, owningGroupId: W }),
					makeLibrary({ id: otherLibrary, owningGroupId: X }),
				],
				library_item: [
					makeItem(itemId, libraryId),
					makeItem('item_x000111122223333', otherLibrary),
				],
			})
			// 'a~' and 'a1~' have the shape of a key but sort above every key that can be made.
			const tooLong = 'a' + '1'.repeat(256)
			for (const index of ['', 'a10', 'nope', 'a~', 'a1~', 'a 1', 'a1é', tooLong, 5 as any]) {
				await expectBadRequest(() => mutators.library_item.reorder(tx, { id: itemId, index }))
			}
			await expectForbidden(() =>
				mutators.library_item.reorder(tx, { id: 'item_x000111122223333', index: 'a5' })
			)
			expect(store.library_item.map((i) => i.index)).toEqual(['a1', 'a1'])
		})
	})

	describe('library.ensureDefault', () => {
		it('creates my default library in my home workspace', async () => {
			const { store, tx, mutators } = setup()
			await mutators.library.ensureDefault(tx, { id: libraryId, name: 'My stash' })
			expect(store.library).toMatchObject([
				{ id: libraryId, name: 'My stash', owningGroupId: me, createdBy: me, isDefault: true },
			])
		})

		it('does nothing when I already have one, whatever id it is given', async () => {
			const { store, tx, mutators } = setup({
				library: [makeLibrary({ id: libraryId, owningGroupId: me, isDefault: true })],
			})
			await mutators.library.ensureDefault(tx, { id: 'coll_bbbb11112222cccc', name: 'Mine' })
			await mutators.library.ensureDefault(tx, { id: libraryId, name: 'Mine' })
			expect(store.library.map((l) => [l.id, l.name])).toEqual([[libraryId, 'Shapes']])
		})

		it("isn't satisfied by another user's default or a library that isn't one", async () => {
			const { store, tx, mutators } = setup({
				library: [
					makeLibrary({ id: 'coll_other1111222233', owningGroupId: other, isDefault: true }),
					makeLibrary({ id: 'coll_mine11112222333', owningGroupId: me }),
				],
			})
			await mutators.library.ensureDefault(tx, { id: libraryId, name: 'My stash' })
			expect(store.library.filter((l) => l.isDefault).map((l) => l.owningGroupId)).toEqual([
				other,
				me,
			])
		})

		it('rejects a bad id or one that names another library', async () => {
			const { tx, mutators } = setup({
				library: [makeLibrary({ id: libraryId, owningGroupId: X })],
			})
			await expectBadRequest(() => mutators.library.ensureDefault(tx, { id: 'short', name: 'x' }))
			await expectBadRequest(() => mutators.library.ensureDefault(tx, { id: libraryId, name: 'x' }))
		})
	})

	describe('file_library', () => {
		const fileW = 'file_w'
		const fileX = 'file_x'
		const fileShared = 'file_shared'
		const libraryX = 'coll_xxxx11112222xxxx'

		function setupFiles(tables: Partial<TableStore> = {}) {
			return setup({
				file: [
					makeFile({ id: fileW, owningGroupId: W }),
					makeFile({ id: fileX, owningGroupId: X }),
					makeFile({ id: fileShared, owningGroupId: X, shared: true }),
				],
				library: [
					makeLibrary({ id: libraryId, owningGroupId: W }),
					makeLibrary({ id: libraryX, owningGroupId: X }),
				],
				...tables,
			})
		}

		it("adds a library from any workspace I'm in to a file I can edit, once", async () => {
			const { store, tx, mutators } = setupFiles({
				library: [
					makeLibrary({ id: libraryId, owningGroupId: V }),
					makeLibrary({ id: 'coll_home11112222333', owningGroupId: me }),
				],
			})
			await mutators.file_library.add(tx, { fileId: fileW, libraryId })
			await mutators.file_library.add(tx, { fileId: fileW, libraryId })
			await mutators.file_library.add(tx, { fileId: fileW, libraryId: 'coll_home11112222333' })
			expect(store.file_library).toMatchObject([
				{ fileId: fileW, libraryId, addedBy: me },
				{ fileId: fileW, libraryId: 'coll_home11112222333', addedBy: me },
			])
		})

		it("can't add to a file I can only view, or can't access", async () => {
			const { store, tx, mutators } = setupFiles()
			await expectForbidden(() => mutators.file_library.add(tx, { fileId: fileShared, libraryId }))
			await expectForbidden(() => mutators.file_library.add(tx, { fileId: fileX, libraryId }))
			expect(store.file_library).toEqual([])
		})

		it("can't add a library from a workspace I'm not in, even one already added elsewhere", async () => {
			const { store, tx, mutators } = setupFiles({
				file_library: [
					{ fileId: fileShared, libraryId: libraryX, addedBy: other, addedAt: 1, sortIndex: null },
				],
			})
			await expectForbidden(() =>
				mutators.file_library.add(tx, { fileId: fileW, libraryId: libraryX })
			)
			expect(store.file_library).toHaveLength(1)
		})

		it("can't add my default library, which would show it to everyone on the file", async () => {
			const stash = 'coll_home11112222333'
			const { store, tx, mutators } = setupFiles({
				library: [makeLibrary({ id: stash, owningGroupId: me, isDefault: true })],
			})
			await expectForbidden(() =>
				mutators.file_library.add(tx, { fileId: fileW, libraryId: stash })
			)
			expect(store.file_library).toEqual([])
		})

		it("rejects a file or library that doesn't exist, or a deleted file", async () => {
			const { tx, mutators } = setupFiles({
				file: [makeFile({ id: fileW, owningGroupId: W, isDeleted: true })],
			})
			await expectBadRequest(() => mutators.file_library.add(tx, { fileId: 'nope', libraryId }))
			await expectBadRequest(() => mutators.file_library.add(tx, { fileId: fileW, libraryId }))
			const { tx: tx2, mutators: m2 } = setupFiles()
			await expectBadRequest(() => m2.file_library.add(tx2, { fileId: fileW, libraryId: 'nope' }))
		})

		it('orders the libraries of a file I can edit as listed, leaving out the ones it lacks', async () => {
			const { store, tx, mutators } = setupFiles({
				file_library: [
					{ fileId: fileW, libraryId, addedBy: me, addedAt: 1, sortIndex: null },
					{ fileId: fileW, libraryId: libraryX, addedBy: other, addedAt: 1, sortIndex: null },
					{ fileId: fileShared, libraryId, addedBy: other, addedAt: 1, sortIndex: null },
				],
			})
			await mutators.file_library.reorder(tx, {
				fileId: fileW,
				libraryIds: [libraryX, 'nope', libraryX, libraryId],
			})
			expect(store.file_library.map((r) => [r.fileId, r.libraryId, r.sortIndex])).toEqual([
				[fileW, libraryId, 'a1'],
				[fileW, libraryX, 'a0'],
				[fileShared, libraryId, null],
			])
		})

		it('leaves libraries already in the listed order as they are', async () => {
			const { tx, mutators, mutations } = setupFiles({
				file_library: [
					{ fileId: fileW, libraryId, addedBy: me, addedAt: 1, sortIndex: 'a5' },
					{ fileId: fileW, libraryId: libraryX, addedBy: other, addedAt: 1, sortIndex: 'a2' },
				],
			})
			await mutators.file_library.reorder(tx, { fileId: fileW, libraryIds: [libraryX, libraryId] })
			expect(mutations.filter((m) => m.op === 'update')).toEqual([])
		})

		it("can't reorder the libraries of a file I can only view, and rejects a bad list", async () => {
			const { tx, mutators } = setupFiles()
			await expectForbidden(() =>
				mutators.file_library.reorder(tx, { fileId: fileShared, libraryIds: [libraryId] })
			)
			await expectBadRequest(() =>
				mutators.file_library.reorder(tx, { fileId: fileW, libraryIds: [1] as any })
			)
		})

		it('removes a library from a file I can edit, whoever added it', async () => {
			const { store, tx, mutators } = setupFiles({
				file_library: [
					{ fileId: fileW, libraryId: libraryX, addedBy: other, addedAt: 1, sortIndex: null },
					{ fileId: fileShared, libraryId: libraryX, addedBy: other, addedAt: 1, sortIndex: null },
				],
			})
			await mutators.file_library.remove(tx, { fileId: fileW, libraryId: libraryX })
			expect(store.file_library.map((r) => r.fileId)).toEqual([fileShared])
		})

		describe('removing with deleteIfDisposable', () => {
			const remove = (
				mutators: ReturnType<typeof createMutators>,
				tx: Transaction<TlaSchema>,
				id: string
			) =>
				mutators.file_library.remove(tx, { fileId: fileW, libraryId: id, deleteIfDisposable: true })
			const packCopy = makeLibrary({ id: libraryId, owningGroupId: W, meta: { packId: 'math' } })

			it('deletes the library when it has no items', async () => {
				const { store, tx, mutations, mutators } = setupFiles({
					file_library: [{ fileId: fileW, libraryId, addedBy: me, addedAt: 1, sortIndex: null }],
				})
				await remove(mutators, tx, libraryId)
				expect(store.file_library).toEqual([])
				expect(store.library.map((l) => l.id)).toEqual([libraryX])
				expect(mutations).toContainEqual({
					op: 'delete',
					table: 'library',
					data: { id: libraryId },
				})
			})

			it('only removes it from the file when it has an item', async () => {
				const { store, tx, mutators } = setupFiles({
					file_library: [{ fileId: fileW, libraryId, addedBy: me, addedAt: 1, sortIndex: null }],
					library_item: [makeItem('item_1111222233334444', libraryId)],
				})
				await remove(mutators, tx, libraryId)
				expect(store.file_library).toEqual([])
				expect(store.library.map((l) => l.id)).toEqual([libraryId, libraryX])
				expect(store.library_item).toHaveLength(1)
			})

			it('only removes my default library from the file', async () => {
				const { store, tx, mutators } = setupFiles({
					library: [makeLibrary({ id: libraryId, owningGroupId: me, isDefault: true })],
					file_library: [{ fileId: fileW, libraryId, addedBy: me, addedAt: 1, sortIndex: null }],
				})
				await remove(mutators, tx, libraryId)
				expect(store.file_library).toEqual([])
				expect(store.library).toHaveLength(1)
			})

			it('deletes an unchanged pack copy when no other file shows it', async () => {
				const { store, tx, mutators } = setupFiles({
					library: [packCopy],
					file_library: [{ fileId: fileW, libraryId, addedBy: me, addedAt: 1, sortIndex: null }],
					library_item: [makeItem('item_1111222233334444', libraryId)],
				})
				await remove(mutators, tx, libraryId)
				expect(store.file_library).toEqual([])
				expect(store.library).toEqual([])
			})

			it('only removes an unchanged pack copy from the file when another file shows it', async () => {
				const { store, tx, mutators } = setupFiles({
					library: [packCopy],
					file_library: [
						{ fileId: fileW, libraryId, addedBy: me, addedAt: 1, sortIndex: null },
						{ fileId: fileShared, libraryId, addedBy: other, addedAt: 1, sortIndex: null },
					],
					library_item: [makeItem('item_1111222233334444', libraryId)],
				})
				await remove(mutators, tx, libraryId)
				expect(store.file_library.map((r) => r.fileId)).toEqual([fileShared])
				expect(store.library.map((l) => l.id)).toEqual([libraryId])
			})

			it('only removes a changed pack copy, or my default, from the file', async () => {
				const { store, tx, mutators } = setupFiles({
					library: [
						makeLibrary({ id: libraryId, owningGroupId: W, meta: { packVersion: 1 } }),
						makeLibrary({
							id: libraryX,
							owningGroupId: me,
							isDefault: true,
							meta: { packId: 'math' },
						}),
					],
					file_library: [
						{ fileId: fileW, libraryId, addedBy: me, addedAt: 1, sortIndex: null },
						{ fileId: fileW, libraryId: libraryX, addedBy: me, addedAt: 1, sortIndex: null },
					],
					library_item: [
						makeItem('item_1111222233334444', libraryId),
						makeItem('item_5555666677778888', libraryX),
					],
				})
				await remove(mutators, tx, libraryId)
				await remove(mutators, tx, libraryX)
				expect(store.file_library).toEqual([])
				expect(store.library.map((l) => l.id)).toEqual([libraryId, libraryX])
			})

			it("only removes a library from a workspace I'm not in from the file", async () => {
				const { store, tx, mutators } = setupFiles({
					file_library: [
						{ fileId: fileW, libraryId: libraryX, addedBy: other, addedAt: 1, sortIndex: null },
					],
				})
				await remove(mutators, tx, libraryX)
				expect(store.file_library).toEqual([])
				expect(store.library.map((l) => l.id)).toEqual([libraryId, libraryX])
			})
		})

		it("can't remove a library from a file I can only view, or can't access", async () => {
			const { store, tx, mutators } = setupFiles({
				file_library: [
					{ fileId: fileShared, libraryId: libraryX, addedBy: other, addedAt: 1, sortIndex: null },
				],
			})
			await expectForbidden(() =>
				mutators.file_library.remove(tx, { fileId: fileShared, libraryId: libraryX })
			)
			await expectForbidden(() =>
				mutators.file_library.remove(tx, { fileId: fileX, libraryId: libraryX })
			)
			expect(store.file_library).toHaveLength(1)
		})

		it("leaves a file's added libraries to their workspaces' members to change", async () => {
			const { tx, mutators } = setupFiles({
				file_library: [
					{ fileId: fileShared, libraryId: libraryX, addedBy: other, addedAt: 1, sortIndex: null },
				],
				library_item: [makeItem('item_1111222233334444', libraryX)],
			})
			await expectForbidden(() => mutators.library.rename(tx, { id: libraryX, name: 'Mine' }))
			await expectForbidden(() => mutators.library.delete(tx, { id: libraryX }))
			await expectForbidden(() =>
				mutators.library_item.update(tx, { id: 'item_1111222233334444', name: 'Mine' })
			)
		})
	})

	describe('limits', () => {
		const fullWorkspace = () =>
			Array.from({ length: MAX_NUMBER_OF_LIBRARIES }, (_, i) =>
				makeLibrary({ id: `coll_full${String(i).padStart(11, '0')}`, owningGroupId: W })
			)
		const fullLibrary = (inLibrary: string) =>
			Array.from({ length: MAX_NUMBER_OF_LIBRARY_ITEMS }, (_, i) =>
				makeItem(`item_full${String(i).padStart(11, '0')}`, inLibrary)
			)
		const expectRefused = (fn: () => Promise<any>, code: ZErrorCode) =>
			expect(fn()).rejects.toThrow(code)

		for (const location of ['server', 'client'] as const) {
			it(`refuses a library past the cap in a workspace, on the ${location}`, async () => {
				const { store, tx, mutators } = setup({ library: fullWorkspace() }, location)
				await expectRefused(
					() => mutators.library.create(tx, { id: libraryId, name: 'One more', owningGroupId: W }),
					ZErrorCode.max_libraries_reached
				)
				expect(store.library).toHaveLength(MAX_NUMBER_OF_LIBRARIES)
				await mutators.library.create(tx, { id: libraryId, name: 'Elsewhere', owningGroupId: V })
				expect(store.library).toHaveLength(MAX_NUMBER_OF_LIBRARIES + 1)
			})

			it(`refuses moving an item into a full library, on the ${location}`, async () => {
				const full = 'coll_cccc11112222dddd'
				const itemId = 'item_1111222233334444'
				const { store, tx, mutators } = setup(
					{
						library: [
							makeLibrary({ id: libraryId, owningGroupId: W }),
							makeLibrary({ id: full, owningGroupId: W }),
						],
						library_item: [makeItem(itemId, libraryId), ...fullLibrary(full)],
					},
					location
				)
				await expectRefused(
					() => mutators.library_item.move(tx, { id: itemId, libraryId: full }),
					ZErrorCode.max_library_items_reached
				)
				expect(store.library_item[0].libraryId).toBe(libraryId)
			})
		}
	})
})
