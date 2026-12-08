import {
	MAX_LIBRARY_ITEMS_PER_REQUEST,
	MAX_LIBRARY_ITEMS_REQUEST_BYTES,
	MAX_LIBRARY_ITEM_UPLOADS_PER_REQUEST,
	MAX_LIBRARY_META_LENGTH,
	MAX_NUMBER_OF_LIBRARY_ITEMS,
	ZErrorCode,
} from '@tldraw/dotcom-shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_R2_CONNECTIONS } from '../../libraryStorage'
import { createFakeKysely, insertedRows } from '../../test/fakeKysely'
import { createFakeR2 } from '../../test/fakeR2'
import { Environment } from '../../types'

vi.mock('../../postgres', () => ({ createPostgresConnectionPool: vi.fn() }))
vi.mock('../../utils/tla/getAuth', () => ({ requireAuth: vi.fn() }))
vi.mock('../../utils/featureFlags', () => ({ canUseLibraries: vi.fn() }))

const { createPostgresConnectionPool } = await import('../../postgres')
const { requireAuth } = await import('../../utils/tla/getAuth')
const { canUseLibraries } = await import('../../utils/featureFlags')
const { addLibraryItems, getLibraryItemContent } = await import('./libraryItems')
const { processLibraryItemObjectEffect } = await import('../../libraryEffects')

const ME = 'user_aaaa11112222bbbb'
const W = 'group_www11112222www'
const LIBRARY_ID = 'coll_aaaa11112222bbbb'
const ITEM_ID = 'item_1111222233334444'
const OTHER_ID = 'item_5555666677778888'
const CONTENT = { formatVersion: 1, content: { shapes: [], rootShapeIds: [], schema: {} } }
const CONTENT_KEY = 'library-items/content_1111222233334444/content.json'
const png = () => new Blob([new Uint8Array([1])], { type: 'image/png' })

// The library and the user's role, no item with the ids, its item count, the queued deletes, the
// library's lock and its count again, its highest item index (none), then the inserted rows' ids.
const adding = (access: unknown, ids = [ITEM_ID]) => [
	[access],
	[],
	[],
	[],
	[],
	[],
	[],
	ids.map((id) => ({ id })),
]

function mockPool(resultSets: (unknown[] | Error)[]) {
	const fake = createFakeKysely(resultSets)
	vi.mocked(createPostgresConnectionPool).mockReturnValue(fake.db)
	return fake
}

function makeEnv() {
	return {
		ROOMS: createFakeR2(),
		UPLOADS: createFakeR2(),
		USER_CONTENT_URL: 'https://content.test',
	} as unknown as Environment
}

const uploadNames = async (env: Environment) =>
	(await env.UPLOADS.list()).objects.map((o: { key: string }) => o.key)

type FakeKysely = ReturnType<typeof mockPool>

// The library_item_object rows inserted, as [itemId, bucket, objectName].
function objectRows(fake: FakeKysely) {
	const insert = fake.queries.find((q) => q.sql.startsWith('insert into "library_item_object"'))
	const parameters = (insert?.parameters ?? []) as string[]
	return Array.from({ length: parameters.length / 3 }, (_, i) => parameters.slice(i * 3, i * 3 + 3))
}

interface QueuedObject {
	bucket: 'rooms' | 'uploads'
	objectName: string
}

// The objects queued for deletion, from the effect_outbox insert.
function queuedObjects(fake: FakeKysely): QueuedObject[] {
	const insert = fake.queries.find((q) => q.sql.startsWith('INSERT INTO effect_outbox'))
	const parameters = (insert?.parameters ?? []) as string[]
	return parameters.filter((_, i) => i % 2 === 1).map((payload) => JSON.parse(payload))
}

const namedObjects = (fake: FakeKysely): QueuedObject[] =>
	objectRows(fake).map(([, bucket, objectName]) => ({
		bucket: bucket as QueuedObject['bucket'],
		objectName,
	}))

// Every object stored, by bucket and name.
const storedObjects = async (env: Environment) => [
	...(await env.ROOMS.list()).objects.map((o: { key: string }) => `rooms/${o.key}`),
	...(await uploadNames(env)).map((name) => `uploads/${name}`),
]

// Records each object put to either bucket from here on.
function recordPuts(env: Environment): QueuedObject[] {
	const written: QueuedObject[] = []
	for (const [bucket, r2] of [
		['rooms', env.ROOMS],
		['uploads', env.UPLOADS],
	] as const) {
		const put = r2.put.bind(r2)
		r2.put = (async (...args: Parameters<R2Bucket['put']>) => {
			written.push({ bucket, objectName: args[0] })
			return put(...args)
		}) as R2Bucket['put']
	}
	return written
}

const objectKey = (object: QueuedObject) => `${object.bucket}/${object.objectName}`
const byKey = (objects: QueuedObject[]) => objects.map(objectKey).sort()

// Drains the queued deletes as the effect processor would once their grace period is over, with
// the objects in `named` still named by rows.
async function drainQueued(env: Environment, queued: QueuedObject[], named: QueuedObject[]) {
	const key = (object: QueuedObject) => `${object.bucket}/${object.objectName}`
	const used = new Set(named.map(key))
	for (const object of queued) {
		await processLibraryItemObjectEffect(
			{
				isObjectUsed: async (o) => used.has(key(o)),
				deleteObject: async (o) => {
					await (o.bucket === 'rooms' ? env.ROOMS : env.UPLOADS).delete(o.objectName)
				},
			},
			{ command: 'delete', payload: object } as any
		)
	}
}

// An added item's content key, and the content stored under it.
async function storedContent(env: Environment, fake: FakeKysely, id = ITEM_ID) {
	const [, , key] = objectRows(fake).find(
		([itemId, bucket]) => itemId === id && bucket === 'rooms'
	)!
	return { key, content: await (await env.ROOMS.get(key))!.json<any>() }
}

interface ItemFields {
	id?: string
	name?: string
	content?: string
	thumbnail?: Blob
	darkThumbnail?: Blob
	meta?: string
}

// A request adding the items, each listed by its id and name unless `list` replaces the listing.
function addRequest(items: ItemFields[], list?: unknown, fields: Record<string, string> = {}) {
	const form = new FormData()
	for (const [name, value] of Object.entries(fields)) form.set(name, value)
	const listed = items.map(({ id = ITEM_ID, name }) => ({
		id,
		...(name === undefined ? {} : { name }),
	}))
	form.set('items', JSON.stringify(list === undefined ? listed : list))
	for (const { id = ITEM_ID, content, thumbnail, darkThumbnail, meta } of items) {
		if (content !== undefined) form.set(`content:${id}`, content)
		if (thumbnail) form.set(`thumbnail:${id}`, thumbnail)
		if (darkThumbnail) form.set(`darkThumbnail:${id}`, darkThumbnail)
		if (meta !== undefined) form.set(`meta:${id}`, meta)
	}
	return Object.assign(
		new Request(`https://sync.tldraw.xyz/app/libraries/${LIBRARY_ID}/items`, {
			method: 'POST',
			body: form,
		}),
		{ params: { libraryId: LIBRARY_ID } }
	) as any
}

const valid = (id = ITEM_ID): ItemFields => ({ id, content: JSON.stringify(CONTENT) })

function getRequest() {
	return Object.assign(
		new Request(`https://sync.tldraw.xyz/app/library-items/${ITEM_ID}/content`),
		{ params: { itemId: ITEM_ID } }
	) as any
}

const libraryAccess = (owningGroupId: string, role: string | null, createdBy = ME) => ({
	id: LIBRARY_ID,
	name: 'Shapes',
	owningGroupId,
	meta: {},
	createdBy,
	role,
})

const itemAccess = (role: string | null, isOnAccessibleFile = false) => ({
	id: ITEM_ID,
	libraryId: LIBRARY_ID,
	name: null,
	thumbnail: 'https://content.test/thumb_1-png',
	contentKey: CONTENT_KEY,
	createdBy: ME,
	createdAt: 1,
	updatedAt: 1,
	owningGroupId: W,
	role,
	isOnAccessibleFile,
})

beforeEach(() => {
	vi.mocked(requireAuth).mockResolvedValue({ userId: ME } as any)
	vi.mocked(canUseLibraries).mockResolvedValue(true)
})

afterEach(() => vi.clearAllMocks())

describe('addLibraryItems', () => {
	it("stores a member's item and inserts its row under the id the client picked", async () => {
		const fake = mockPool(adding(libraryAccess(W, 'member')))
		const env = makeEnv()
		const response = await addLibraryItems(
			addRequest([
				{
					content: JSON.stringify(CONTENT),
					thumbnail: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }),
					name: '  Button  ',
				},
			]),
			env
		)

		expect(response.status).toBe(200)
		const {
			items: [{ id, thumbnail }],
		} = (await response.json()) as { items: { id: string; thumbnail: string }[] }
		expect(id).toBe(ITEM_ID)
		const stored = await storedContent(env, fake)
		expect(stored.content).toEqual(CONTENT)
		expect(stored.key).not.toContain(ITEM_ID)
		const [objectName] = await uploadNames(env)
		expect(objectName).toMatch(/-webp$/)
		expect(objectName).not.toContain(ITEM_ID)
		expect(thumbnail).toBe(`https://content.test/${objectName}`)
		const insert = fake.queries.find((q) => q.sql.startsWith('insert into "library_item" '))!
		expect(insert.parameters).toEqual(
			expect.arrayContaining([
				ITEM_ID,
				LIBRARY_ID,
				'Button',
				JSON.stringify(thumbnail),
				stored.key,
				ME,
			])
		)
		expect(objectRows(fake)).toEqual([
			[ITEM_ID, 'rooms', stored.key],
			[ITEM_ID, 'uploads', objectName],
		])
	})

	it("stores each item's meta on its row, and {} for an item without", async () => {
		const fake = mockPool(adding(libraryAccess(W, 'member'), [ITEM_ID, OTHER_ID]))
		const meta = { category: 'Actions', tags: ['button'], source: 'tldraw' }
		const response = await addLibraryItems(
			addRequest([{ ...valid(), meta: JSON.stringify(meta) }, valid(OTHER_ID)]),
			makeEnv()
		)
		expect(response.status).toBe(200)
		const insert = fake.queries.find((q) => q.sql.startsWith('insert into "library_item"'))!
		expect(insertedRows(insert)).toMatchObject([
			{ id: ITEM_ID, meta },
			{ id: OTHER_ID, meta: {} },
		])
	})

	describe("a starter pack's copy", () => {
		const clearsPackId = (fake: FakeKysely) =>
			fake.queries.some((q) =>
				q.sql.startsWith('update "library" set "meta" = "meta" - \'packId\'')
			)

		it('stops being one once items are added, in the same transaction', async () => {
			const fake = mockPool(adding(libraryAccess(W, 'member')))
			const response = await addLibraryItems(addRequest([valid()]), makeEnv())
			expect(response.status).toBe(200)
			const sqls = fake.queries.map((q) => q.sql)
			const update = sqls.findIndex((q) => q.startsWith('update "library"'))
			expect(sqls[update]).toBe(
				`update "library" set "meta" = "meta" - 'packId' where "id" = $1 and "meta" ? 'packId'`
			)
			const begin = sqls.indexOf('begin')
			const commit = sqls.indexOf('commit')
			const insert = sqls.findIndex((q) => q.startsWith('insert into "library_item"'))
			expect(begin).toBeGreaterThanOrEqual(0)
			for (const statement of [update, insert]) {
				expect(statement).toBeGreaterThan(begin)
				expect(statement).toBeLessThan(commit)
			}
		})

		it('stays one while its creator fills it with the pack’s items', async () => {
			const fake = mockPool(adding(libraryAccess(W, 'member')))
			const response = await addLibraryItems(
				addRequest([valid()], undefined, { fillsPackCopy: 'true' }),
				makeEnv()
			)
			expect(response.status).toBe(200)
			expect(clearsPackId(fake)).toBe(false)
		})

		it('stops being one when someone else says they are filling it', async () => {
			const fake = mockPool(adding(libraryAccess(W, 'member', 'user_cccc11112222dddd')))
			const response = await addLibraryItems(
				addRequest([valid()], undefined, { fillsPackCopy: 'true' }),
				makeEnv()
			)
			expect(response.status).toBe(200)
			expect(clearsPackId(fake)).toBe(true)
		})
	})

	it('stores a light and a dark thumbnail', async () => {
		const fake = mockPool(adding(libraryAccess(W, 'member')))
		const env = makeEnv()
		const response = await addLibraryItems(
			addRequest([
				{
					content: JSON.stringify(CONTENT),
					thumbnail: new Blob([new Uint8Array([1])], { type: 'image/png' }),
					darkThumbnail: new Blob([new Uint8Array([2])], { type: 'image/webp' }),
				},
			]),
			env
		)

		expect(response.status).toBe(200)
		const {
			items: [{ thumbnail }],
		} = (await response.json()) as { items: { thumbnail: { light: string; dark: string } }[] }
		const names = await uploadNames(env)
		expect(names).toHaveLength(2)
		expect(thumbnail.light).toMatch(/^https:\/\/content\.test\/.+-png$/)
		expect(thumbnail.dark).toMatch(/^https:\/\/content\.test\/.+-webp$/)
		const insert = fake.queries.find((q) => q.sql.startsWith('insert into "library_item" '))!
		expect(insert.parameters).toContain(JSON.stringify(thumbnail))
		expect(objectRows(fake).map(([, , name]) => name)).toEqual(expect.arrayContaining(names))
	})

	it('stores an SVG thumbnail as an SVG upload', async () => {
		mockPool(adding(libraryAccess(W, 'member')))
		const env = makeEnv()
		const put = vi.spyOn(env.UPLOADS, 'put')
		const response = await addLibraryItems(
			addRequest([
				{
					content: JSON.stringify(CONTENT),
					thumbnail: new Blob(['<svg/>'], { type: 'image/svg+xml' }),
				},
			]),
			env
		)

		expect(response.status).toBe(200)
		const [objectName] = await uploadNames(env)
		expect(objectName).toMatch(/-svg$/)

		expect(put).toHaveBeenCalledWith(
			objectName,
			expect.anything(),
			expect.objectContaining({ httpMetadata: { contentType: 'image/svg+xml' } })
		)
		expect(await (await env.UPLOADS.get(objectName))?.text()).toBe('<svg/>')
	})

	it('queues every object it stores for deletion before storing any', async () => {
		const fake = mockPool(adding(libraryAccess(W, 'member'), [ITEM_ID, OTHER_ID]))
		const env = makeEnv()
		const queuedAtEachPut: number[] = []
		for (const bucket of [env.ROOMS, env.UPLOADS]) {
			const put = bucket.put.bind(bucket)
			bucket.put = (async (...args: Parameters<R2Bucket['put']>) => {
				queuedAtEachPut.push(queuedObjects(fake).length)
				return put(...args)
			}) as R2Bucket['put']
		}
		const response = await addLibraryItems(
			addRequest([
				{ ...valid(), thumbnail: png(), darkThumbnail: png() },
				{ ...valid(OTHER_ID), thumbnail: png() },
			]),
			env
		)
		expect(response.status).toBe(200)
		expect(queuedAtEachPut).toEqual([5, 5, 5, 5, 5])
		expect(queuedObjects(fake)).toEqual(expect.arrayContaining(namedObjects(fake)))
		expect(fake.queries.filter((q) => q.sql.startsWith('INSERT INTO effect_outbox'))).toHaveLength(
			1
		)
	})

	it('leaves nothing behind once its queued deletes drain, when the rows are never inserted', async () => {
		const fake = mockPool(adding(libraryAccess(W, 'member')))
		vi.spyOn(fake.db, 'transaction').mockImplementation(() => {
			throw new Error('the worker was stopped')
		})
		const env = makeEnv()
		await expect(
			addLibraryItems(addRequest([{ ...valid(), thumbnail: png() }]), env)
		).rejects.toThrow('the worker was stopped')
		// what it stored stays until the processor drains the queued deletes
		expect(await storedObjects(env)).toHaveLength(2)

		await drainQueued(env, queuedObjects(fake), [])
		expect(await storedObjects(env)).toEqual([])
	})

	it('keeps what added items name when their queued deletes drain', async () => {
		const fake = mockPool(adding(libraryAccess(W, 'member')))
		const env = makeEnv()
		const response = await addLibraryItems(addRequest([{ ...valid(), thumbnail: png() }]), env)
		expect(response.status).toBe(200)
		await drainQueued(env, queuedObjects(fake), namedObjects(fake))
		expect(await storedObjects(env)).toHaveLength(2)
	})

	it('answers 409 without storing or queueing anything when the items would overfill the library', async () => {
		const fake = mockPool([
			[libraryAccess(W, 'member')],
			[],
			[{ count: String(MAX_NUMBER_OF_LIBRARY_ITEMS - 1) }],
		])
		const env = makeEnv()
		const response = await addLibraryItems(
			addRequest([{ ...valid(), thumbnail: png() }, valid(OTHER_ID)]),
			env
		)

		expect(response.status).toBe(409)
		expect(await response.json()).toEqual({ error: ZErrorCode.max_library_items_reached })
		expect(await storedObjects(env)).toEqual([])
		expect(fake.queries.some((q) => /^insert/i.test(q.sql))).toBe(false)
	})

	it('inserts no row, and leaves nothing once drained, when another add fills the library first', async () => {
		const fake = mockPool([
			[libraryAccess(W, 'member')],
			[],
			[{ count: String(MAX_NUMBER_OF_LIBRARY_ITEMS - 1) }],
			[],
			[],
			[{ count: String(MAX_NUMBER_OF_LIBRARY_ITEMS) }],
		])
		const env = makeEnv()
		const response = await addLibraryItems(addRequest([{ ...valid(), thumbnail: png() }]), env)

		expect(response.status).toBe(409)
		const sqls = fake.queries.map((q) => q.sql)
		expect(sqls.some((sql) => sql.startsWith('insert into "library_item'))).toBe(false)
		expect(sqls.some((sql) => sql.endsWith('for no key update'))).toBe(true)
		await drainQueued(env, queuedObjects(fake), [])
		expect(await storedObjects(env)).toEqual([])
	})

	it("stores each request's content under keys of its own", async () => {
		const env = makeEnv()
		const keys: string[] = []
		for (let i = 0; i < 2; i++) {
			const fake = mockPool(adding(libraryAccess(W, 'member')))
			await addLibraryItems(addRequest([valid()]), env)
			keys.push((await storedContent(env, fake)).key)
		}
		expect(keys[0]).not.toBe(keys[1])
	})

	it('answers 404 without storing anything when the libraries flag is off for me', async () => {
		vi.mocked(canUseLibraries).mockResolvedValue(false)
		const env = makeEnv()
		const response = await addLibraryItems(
			addRequest([
				{
					content: JSON.stringify(CONTENT),
					thumbnail: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }),
				},
			]),
			env
		)
		expect(response.status).toBe(404)
		expect(canUseLibraries).toHaveBeenCalledWith(env, ME)
		expect(createPostgresConnectionPool).not.toHaveBeenCalled()
		expect((await env.ROOMS.list()).objects).toEqual([])
		expect(await uploadNames(env)).toEqual([])
	})

	it('adds to a library in my home workspace, which may have no group_user row', async () => {
		mockPool(adding(libraryAccess(ME, null)))
		const response = await addLibraryItems(
			addRequest([{ content: JSON.stringify(CONTENT) }]),
			makeEnv()
		)
		expect(response.status).toBe(200)
	})

	it.each([
		['a workspace I am not in', [[libraryAccess(W, null)]]],
		["another user's home workspace", [[libraryAccess('user_cccc11112222dddd', null)]]],
		['a library that does not exist', [[]]],
	])('answers 404 for %s and stores nothing', async (_, resultSets) => {
		const fake = mockPool(resultSets)
		const env = makeEnv()
		const response = await addLibraryItems(addRequest([{ content: JSON.stringify(CONTENT) }]), env)
		expect(response.status).toBe(404)
		expect((await env.ROOMS.list()).objects).toEqual([])
		expect(await uploadNames(env)).toEqual([])
		expect(fake.queries.some((q) => q.sql.startsWith('insert'))).toBe(false)
	})

	it.each<[string, ItemFields[], unknown?]>([
		['content that is not JSON', [{ content: '{' }]],
		['JSON that is not item content', [{ content: JSON.stringify({ shapes: [] }) }]],
		['an item without content', [{}]],
		[
			'item content with an asset that is not an object',
			[{ content: JSON.stringify({ formatVersion: 1, content: { assets: [null] } }) }],
		],
		[
			'a GIF thumbnail',
			[{ ...valid(), thumbnail: new Blob([new Uint8Array([1])], { type: 'image/gif' }) }],
		],
		[
			'a dark thumbnail without a light one',
			[{ ...valid(), darkThumbnail: new Blob([new Uint8Array([2])], { type: 'image/png' }) }],
		],
		['a request without a list of items', [valid()], null],
		['an empty list of items', [], []],
		['an item without an id', [valid()], [{}]],
		['an id uniqueId would not make', [valid('item_1')]],
		['an id with characters uniqueId does not use', [valid('item/../111222233334444')]],
		['the same id twice', [valid(), valid()]],
		['a bad item after a good one', [valid(), { id: OTHER_ID, content: '{' }]],
		['meta that is not JSON', [{ ...valid(), meta: '{' }]],
		['meta that is not an object', [{ ...valid(), meta: '["Actions"]' }]],
	])('refuses %s, storing nothing', async (_, items, list) => {
		const fake = mockPool(adding(libraryAccess(W, 'member')))
		const env = makeEnv()
		const response = await addLibraryItems(addRequest(items, list), env)
		expect(response.status).toBe(400)
		expect((await env.ROOMS.list()).objects).toEqual([])
		expect(await uploadNames(env)).toEqual([])
		expect(fake.queries).toEqual([])
	})

	it.each<[string, ItemFields[]]>([
		[
			'more items than one request may add',
			Array.from({ length: MAX_LIBRARY_ITEMS_PER_REQUEST + 1 }, (_, i) =>
				valid(`item_${String(i).padStart(16, '0')}`)
			),
		],
		[
			'content that is too large',
			[{ content: JSON.stringify({ ...CONTENT, padding: 'x'.repeat(5_000_000) }) }],
		],
		[
			'meta that is too large',
			[{ ...valid(), meta: JSON.stringify({ padding: 'x'.repeat(MAX_LIBRARY_META_LENGTH) }) }],
		],
		[
			'a thumbnail that is too large',
			[{ ...valid(), thumbnail: new Blob([new Uint8Array(1_000_001)], { type: 'image/png' }) }],
		],
		[
			'items that are too large together',
			Array.from({ length: 3 }, (_, i) => ({
				id: `item_${String(i).padStart(16, '0')}`,
				content: JSON.stringify({ ...CONTENT, padding: 'x'.repeat(3_400_000) }),
			})),
		],
	])('refuses %s with 413, storing nothing', async (_, items) => {
		const fake = mockPool(adding(libraryAccess(W, 'member')))
		const env = makeEnv()
		const response = await addLibraryItems(addRequest(items), env)
		expect(response.status).toBe(413)
		expect((await env.ROOMS.list()).objects).toEqual([])
		expect(await uploadNames(env)).toEqual([])
		expect(fake.queries).toEqual([])
	})

	it('refuses a request too large to read, before reading it', async () => {
		const fake = mockPool(adding(libraryAccess(W, 'member')))
		const request = addRequest([valid()])
		request.headers.set('content-length', String(MAX_LIBRARY_ITEMS_REQUEST_BYTES * 2))

		const response = await addLibraryItems(request, makeEnv())
		expect(response.status).toBe(413)
		expect(request.bodyUsed).toBe(false)
		expect(fake.queries).toEqual([])
	})

	it('refuses a request sent without a content-length once it passes the limit', async () => {
		const fake = mockPool(adding(libraryAccess(W, 'member')))
		const chunk = new Uint8Array(1_000_000)
		let sent = 0
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				sent += chunk.byteLength
				controller.enqueue(chunk)
			},
		})
		const request = Object.assign(
			new Request(`https://sync.tldraw.xyz/app/libraries/${LIBRARY_ID}/items`, {
				method: 'POST',
				headers: { 'content-type': 'multipart/form-data; boundary=x' },
				body,
				duplex: 'half',
			} as RequestInit),
			{ params: { libraryId: LIBRARY_ID } }
		) as any
		const response = await addLibraryItems(request, makeEnv())
		expect(response.status).toBe(413)
		// It stopped reading rather than buffering whatever was sent.
		expect(sent).toBeLessThan(MAX_LIBRARY_ITEMS_REQUEST_BYTES * 2)
		expect(fake.queries).toEqual([])
	})

	it.each(['', '-1', '12'])(
		'refuses a request past the limit whose content-length is %j',
		async (contentLength) => {
			const fake = mockPool(adding(libraryAccess(W, 'member')))
			const chunk = new Uint8Array(1_000_000)
			let sent = 0
			const body = new ReadableStream<Uint8Array>({
				pull(controller) {
					sent += chunk.byteLength
					controller.enqueue(chunk)
				},
			})
			const request = Object.assign(
				new Request(`https://sync.tldraw.xyz/app/libraries/${LIBRARY_ID}/items`, {
					method: 'POST',
					headers: { 'content-type': 'multipart/form-data; boundary=x' },
					body,
					duplex: 'half',
				} as RequestInit),
				{ params: { libraryId: LIBRARY_ID } }
			) as any
			request.headers.set('content-length', contentLength)
			const response = await addLibraryItems(request, makeEnv())
			expect(response.status).toBe(413)
			expect(sent).toBeLessThan(MAX_LIBRARY_ITEMS_REQUEST_BYTES * 2)
			expect(fake.queries).toEqual([])
		}
	)

	it('answers 400 when the request stops arriving part way through', async () => {
		const fake = mockPool(adding(libraryAccess(W, 'member')))
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				controller.error(new Error('client disconnected'))
			},
		})
		const request = Object.assign(
			new Request(`https://sync.tldraw.xyz/app/libraries/${LIBRARY_ID}/items`, {
				method: 'POST',
				headers: { 'content-type': 'multipart/form-data; boundary=x' },
				body,
				duplex: 'half',
			} as RequestInit),
			{ params: { libraryId: LIBRARY_ID } }
		) as any
		const response = await addLibraryItems(request, makeEnv())
		expect(response.status).toBe(400)
		expect(fake.queries).toEqual([])
	})

	it('refuses an id that names an existing item, before queueing or storing anything', async () => {
		const fake = mockPool([[libraryAccess(W, 'member')], [{ id: ITEM_ID }]])
		const env = makeEnv()
		const response = await addLibraryItems(
			addRequest([{ content: JSON.stringify(CONTENT), thumbnail: png() }]),
			env
		)
		expect(response.status).toBe(409)
		expect((await env.ROOMS.list()).objects).toEqual([])
		expect(await uploadNames(env)).toEqual([])
		expect(fake.queries.some((q) => /^insert/i.test(q.sql))).toBe(false)
	})

	it('answers a retry of a request that added its items with those items', async () => {
		const thumbnail = 'https://content.test/thumb_1-png'
		const fake = mockPool([
			[libraryAccess(W, 'member')],
			[{ id: ITEM_ID }],
			[{ id: ITEM_ID, createdAt: 1000, thumbnail }],
		])
		const env = makeEnv()
		const response = await addLibraryItems(
			addRequest([{ content: JSON.stringify(CONTENT), thumbnail: png() }]),
			env
		)
		expect(response.status).toBe(200)
		expect(await response.json()).toEqual({ items: [{ id: ITEM_ID, createdAt: 1000, thumbnail }] })
		expect(await uploadNames(env)).toEqual([])
		const added = fake.queries.at(-1)!
		expect(added.parameters).toEqual(expect.arrayContaining([ITEM_ID, LIBRARY_ID, ME]))
		expect(fake.queries.some((q) => /^insert/i.test(q.sql))).toBe(false)
	})

	it('refuses an id I gave an item in another library, rather than answering with that item', async () => {
		// the id is taken, but by no item of mine in this library
		const fake = mockPool([[libraryAccess(W, 'member')], [{ id: ITEM_ID }], []])
		const response = await addLibraryItems(addRequest([valid()]), makeEnv())
		expect(response.status).toBe(409)
		const added = fake.queries.at(-1)!
		expect(added.sql).toContain('"libraryId" = ')
		expect(added.parameters).toContain(LIBRARY_ID)
	})

	it('answers 404, inserting no row, when the library is deleted while its items are stored', async () => {
		const deleted = Object.assign(new Error('violates foreign key constraint'), {
			code: '23503',
			constraint: 'library_item_library_id_fkey',
		})
		const fake = mockPool([[libraryAccess(W, 'member')], [], [], [], [], [], [], deleted])
		const env = makeEnv()
		const response = await addLibraryItems(addRequest([valid()]), env)
		expect(response.status).toBe(404)
		expect(fake.queries.at(-1)!.sql).toBe('rollback')
		await drainQueued(env, queuedObjects(fake), [])
		expect(await storedObjects(env)).toEqual([])
	})

	it('rethrows a foreign key failure that is not the library going', async () => {
		const failure = Object.assign(new Error('boom'), { code: '23503', constraint: 'other_fkey' })
		mockPool([[libraryAccess(W, 'member')], [], [], [], [], [], [], failure])
		await expect(addLibraryItems(addRequest([valid()]), makeEnv())).rejects.toBe(failure)
	})

	it('refuses a retry when one of its ids is an item someone else added', async () => {
		const SECOND = 'item_5555666677778888'
		const fake = mockPool([
			[libraryAccess(W, 'member')],
			[{ id: ITEM_ID }],
			[{ id: ITEM_ID, createdAt: 1000, thumbnail: null }],
		])
		const response = await addLibraryItems(addRequest([valid(ITEM_ID), valid(SECOND)]), makeEnv())
		expect(response.status).toBe(409)

		const retry = fake.queries.find((q) => q.sql.includes('"createdBy" ='))!
		const index = retry.sql.match(/"createdBy" = \$(\d+)/)![1]
		expect(retry.parameters[Number(index) - 1]).toBe(ME)
	})

	it("answers 409 when another request inserts an id first; its queued deletes remove what it stored, and not the other's", async () => {
		const env = makeEnv()
		await env.UPLOADS.put('abc123-png', new Uint8Array([1, 2, 3]))
		const image = {
			id: 'asset:photo',
			typeName: 'asset',
			type: 'image',
			props: { src: 'https://content.test/abc123-png', w: 10, h: 10 },
			meta: {},
		}
		const fields = {
			content: JSON.stringify({ ...CONTENT, content: { ...CONTENT.content, assets: [image] } }),
			thumbnail: png(),
		}
		const winner = mockPool(adding(libraryAccess(W, 'member')))
		expect((await addLibraryItems(addRequest([fields]), env)).status).toBe(200)
		const winnerStored = await storedObjects(env)

		// no item when it checks, but the insert finds one
		const loser = mockPool([[libraryAccess(W, 'member')], [], [], [], [], [], []])
		const response = await addLibraryItems(addRequest([fields]), env)
		expect(response.status).toBe(409)
		expect(objectRows(loser)).toEqual([])
		expect(loser.queries.at(-1)!.sql).toBe('rollback')
		const loserQueued = queuedObjects(loser)
		expect(loserQueued.filter((o) => winnerStored.includes(`${o.bucket}/${o.objectName}`))).toEqual(
			[]
		)

		await drainQueued(env, [...queuedObjects(winner), ...loserQueued], namedObjects(winner))
		expect((await storedObjects(env)).sort()).toEqual(winnerStored.sort())
	})

	it('inserts no row when another request takes one of the ids', async () => {
		// no item when it checks, but the insert finds the second taken
		const fake = mockPool([[libraryAccess(W, 'member')], [], [], [], [], [], [{ id: ITEM_ID }]])
		const env = makeEnv()
		const response = await addLibraryItems(addRequest([valid(), valid(OTHER_ID)]), env)
		expect(response.status).toBe(409)
		expect(objectRows(fake)).toEqual([])
		expect(fake.queries.at(-1)!.sql).toBe('rollback')
		await drainQueued(env, queuedObjects(fake), [])
		expect(await storedObjects(env)).toEqual([])
	})

	it('adds several items in one insert, in the order listed, each a step newer', async () => {
		const ids = [OTHER_ID, ITEM_ID, 'item_9999000011112222']
		const fake = mockPool(adding(libraryAccess(W, 'member'), ids))
		const env = makeEnv()
		vi.spyOn(Date, 'now').mockReturnValue(1000)
		const response = await addLibraryItems(
			addRequest([
				{ ...valid(ids[0]), name: 'First', thumbnail: png() },
				{ ...valid(ids[1]), name: 'Second' },
				{ ...valid(ids[2]), name: 'Third', thumbnail: png() },
			]),
			env
		)

		expect(response.status).toBe(200)
		const body = (await response.json()) as {
			items: { id: string; createdAt: number; thumbnail: string | null }[]
		}
		expect(body.items.map((item) => [item.id, item.createdAt])).toEqual([
			[ids[0], 1000],
			[ids[1], 1001],
			[ids[2], 1002],
		])
		expect(body.items[0].thumbnail).toMatch(/^https:\/\/content\.test\//)
		expect(body.items[1].thumbnail).toBeNull()
		for (const id of ids) {
			expect((await storedContent(env, fake, id)).content).toEqual(CONTENT)
		}
		const inserts = fake.queries.filter((q) => q.sql.startsWith('insert into "library_item" '))
		expect(inserts).toHaveLength(1)
		const parameters = inserts[0].parameters as unknown[]
		const order = ids.map((id) => parameters.indexOf(id))
		expect(order).toEqual([...order].sort((a, b) => a - b))
		expect(parameters).toEqual(expect.arrayContaining(['First', 'Second', 'Third']))
		vi.restoreAllMocks()
	})

	it("gives added items indexes after the library's highest, under its lock", async () => {
		const ids = [OTHER_ID, ITEM_ID]
		const results = adding(libraryAccess(W, 'member'), ids)
		results[6] = [{ index: 'a5' }]
		const fake = mockPool(results)
		const response = await addLibraryItems(addRequest([valid(ids[0]), valid(ids[1])]), makeEnv())

		expect(response.status).toBe(200)
		const body = (await response.json()) as { items: { id: string; index: string }[] }
		expect(body.items.map((item) => [item.id, item.index])).toEqual([
			[ids[0], 'a6'],
			[ids[1], 'a7'],
		])
		const sqls = fake.queries.map((q) => q.sql)
		const lock = sqls.findIndex((sql) => sql.endsWith('for no key update'))
		const highest = sqls.findIndex((sql) => sql.includes('max("index")'))
		expect(lock).toBeGreaterThan(-1)
		expect(highest).toBeGreaterThan(lock)
		const insert = fake.queries.find((q) => q.sql.startsWith('insert into "library_item" '))!
		expect(insert.parameters).toEqual(expect.arrayContaining(['a6', 'a7']))
	})

	it('stores a few items at a time', async () => {
		const ids = Array.from({ length: 10 }, (_, i) => `item_${String(i).padStart(16, '0')}`)
		mockPool(adding(libraryAccess(W, 'member'), ids))
		const env = makeEnv()
		const put = env.ROOMS.put.bind(env.ROOMS)
		let storing = 0
		let mostAtOnce = 0
		env.ROOMS.put = (async (...args: Parameters<R2Bucket['put']>) => {
			mostAtOnce = Math.max(mostAtOnce, ++storing)
			await new Promise((resolve) => setTimeout(resolve, 5))
			storing--
			return put(...args)
		}) as R2Bucket['put']
		const response = await addLibraryItems(addRequest(ids.map((id) => valid(id))), env)
		expect(response.status).toBe(200)
		expect(mostAtOnce).toBe(MAX_R2_CONNECTIONS)
	})

	it('leaves nothing behind once its queued deletes drain, when one item fails to store', async () => {
		const ids = Array.from({ length: 6 }, (_, i) => `item_${String(i).padStart(16, '0')}`)
		const fake = mockPool(adding(libraryAccess(W, 'member'), ids))
		const env = makeEnv()
		const put = env.UPLOADS.put.bind(env.UPLOADS)
		let thumbnails = 0
		env.UPLOADS.put = (async (...args: Parameters<R2Bucket['put']>) => {
			if (++thumbnails === 3) throw new Error('storage is down')
			return put(...args)
		}) as R2Bucket['put']
		await expect(
			addLibraryItems(addRequest(ids.map((id) => ({ ...valid(id), thumbnail: png() }))), env)
		).rejects.toThrow('storage is down')
		expect(objectRows(fake)).toEqual([])
		await drainQueued(env, queuedObjects(fake), [])
		expect(await storedObjects(env)).toEqual([])
	})
})

describe('addLibraryItems, with uploaded images in the content', () => {
	const image = (src: string, fileId?: string, id = 'asset:photo') => ({
		id,
		typeName: 'asset',
		type: 'image',
		props: { src, w: 10, h: 10 },
		meta: fileId ? { fileId } : {},
	})
	const withAssets = (assets: unknown[]) =>
		JSON.stringify({ ...CONTENT, content: { ...CONTENT.content, assets } })

	it('copies each uploaded image to an object the item owns and points the content at it', async () => {
		const fake = mockPool(adding(libraryAccess(W, 'member')))
		const env = makeEnv()
		await env.UPLOADS.put('abc123-png', new Uint8Array([1, 2, 3]))

		const response = await addLibraryItems(
			addRequest([{ content: withAssets([image('https://content.test/abc123-png', 'file-a')]) }]),
			env
		)

		expect(response.status).toBe(200)
		const uploads = await uploadNames(env)
		const copyName = uploads.find((key: string) => key !== 'abc123-png')!
		expect(copyName).toMatch(/-png$/)
		const { key, content: stored } = await storedContent(env, fake)
		expect(stored.content.assets[0].props.src).toBe(`https://content.test/${copyName}`)
		// so a board it's placed on copies the image for itself
		expect(stored.content.assets[0].meta).toEqual({})
		expect(objectRows(fake)).toEqual([
			[ITEM_ID, 'rooms', key],
			[ITEM_ID, 'uploads', copyName],
		])
	})

	it('names exactly the objects it writes: its content, its copies and both thumbnails', async () => {
		const fake = mockPool(adding(libraryAccess(W, 'member')))
		const env = makeEnv()
		await env.UPLOADS.put('abc123-png', new Uint8Array([1]))
		await env.UPLOADS.put('def456-png', new Uint8Array([2]))
		const written = recordPuts(env)

		const response = await addLibraryItems(
			addRequest([
				{
					content: withAssets([
						image('https://content.test/abc123-png', undefined, 'asset:a'),
						image('https://content.test/def456-png', undefined, 'asset:b'),
					]),
					thumbnail: new Blob([new Uint8Array([3])], { type: 'image/png' }),
					darkThumbnail: new Blob([new Uint8Array([4])], { type: 'image/webp' }),
				},
			]),
			env
		)

		expect(response.status).toBe(200)
		expect(written).toHaveLength(5)
		expect(byKey(namedObjects(fake))).toEqual(byKey(written))
		expect(byKey(queuedObjects(fake))).toEqual(byKey(written))
	})

	it("neither names nor stores the copy of an upload that's missing", async () => {
		const fake = mockPool(adding(libraryAccess(W, 'member')))
		const env = makeEnv()
		await env.UPLOADS.put('abc123-png', new Uint8Array([1]))
		const written = recordPuts(env)

		const response = await addLibraryItems(
			addRequest([
				{
					content: withAssets([
						image('https://content.test/abc123-png', undefined, 'asset:a'),
						image('https://content.test/gone-png', undefined, 'asset:b'),
					]),
					thumbnail: new Blob([new Uint8Array([3])], { type: 'image/png' }),
				},
			]),
			env
		)

		expect(response.status).toBe(200)
		const named = namedObjects(fake)
		expect(byKey(named)).toEqual(byKey(written))
		// the missing upload's copy was queued, but nothing was stored under its name
		const writtenKeys = byKey(written)
		const notStored = queuedObjects(fake).filter(
			(queued) => !writtenKeys.includes(objectKey(queued))
		)
		expect(notStored).toHaveLength(1)
		expect(notStored[0].bucket).toBe('uploads')
		expect(await env.UPLOADS.head(notStored[0].objectName)).toBeNull()

		await drainQueued(env, queuedObjects(fake), named)
		for (const object of named) {
			const r2 = object.bucket === 'rooms' ? env.ROOMS : env.UPLOADS
			expect(await r2.head(object.objectName)).not.toBeNull()
		}
	})

	it('copies an upload once for all the assets that point at it', async () => {
		const fake = mockPool(adding(libraryAccess(W, 'member')))
		const env = makeEnv()
		await env.UPLOADS.put('abc123-png', new Uint8Array([1, 2, 3]))
		const assets = ['asset:a', 'asset:b', 'asset:c'].map((id) =>
			image('https://content.test/abc123-png', 'file-a', id)
		)

		const response = await addLibraryItems(addRequest([{ content: withAssets(assets) }]), env)

		expect(response.status).toBe(200)
		const copies = (await uploadNames(env)).filter((name: string) => name !== 'abc123-png')
		expect(copies).toHaveLength(1)
		const { key, content: stored } = await storedContent(env, fake)
		expect(stored.content.assets.map((asset: any) => asset.props.src)).toEqual(
			assets.map(() => `https://content.test/${copies[0]}`)
		)
		expect(objectRows(fake)).toEqual([
			[ITEM_ID, 'rooms', key],
			[ITEM_ID, 'uploads', copies[0]],
		])
	})

	it('refuses items that refer to more uploads than one request may copy, storing nothing', async () => {
		const fake = mockPool(adding(libraryAccess(W, 'member')))
		const env = makeEnv()
		const assets = Array.from({ length: MAX_LIBRARY_ITEM_UPLOADS_PER_REQUEST + 1 }, (_, i) =>
			image(`https://content.test/upload${i}-png`, 'file-a', `asset:${i}`)
		)

		const response = await addLibraryItems(addRequest([{ content: withAssets(assets) }]), env)

		expect(response.status).toBe(413)
		expect((await env.ROOMS.list()).objects).toEqual([])
		expect(await uploadNames(env)).toEqual([])
		expect(objectRows(fake)).toEqual([])
	})

	it('leaves an asset whose upload is missing, or that is not an upload, as it was', async () => {
		const fake = mockPool(adding(libraryAccess(W, 'member')))
		const env = makeEnv()
		const assets = [image('https://content.test/gone-png'), image('data:image/png;base64,AAAA')]
		const response = await addLibraryItems(addRequest([{ content: withAssets(assets) }]), env)

		expect(response.status).toBe(200)
		const { key, content: stored } = await storedContent(env, fake)
		expect(stored.content.assets).toEqual(assets)
		expect(objectRows(fake)).toEqual([[ITEM_ID, 'rooms', key]])
	})
})

describe('getLibraryItemContent', () => {
	async function storedEnv() {
		const env = makeEnv()
		await env.ROOMS.put(CONTENT_KEY, JSON.stringify(CONTENT))
		return env
	}

	it("serves a member the item's content", async () => {
		const env = await storedEnv()
		mockPool([[itemAccess('member')]])
		const content = await getLibraryItemContent(getRequest(), env)
		expect(content.status).toBe(200)
		expect(await content.json()).toEqual(CONTENT)
	})

	it('returns 404 before opening Postgres when libraries are disabled', async () => {
		vi.mocked(canUseLibraries).mockResolvedValue(false)
		const env = await storedEnv()
		expect((await getLibraryItemContent(getRequest(), env)).status).toBe(404)
		expect(canUseLibraries).toHaveBeenCalledWith(env, ME)
		expect(createPostgresConnectionPool).not.toHaveBeenCalled()
	})

	it("serves someone who isn't a member when the library is added to a file they can access", async () => {
		const env = await storedEnv()
		const fake = mockPool([[itemAccess(null, true)]])
		const content = await getLibraryItemContent(getRequest(), env)
		expect(content.status).toBe(200)
		expect(await content.json()).toEqual(CONTENT)
		const [{ sql, parameters }] = fake.queries
		expect(sql).toContain('"file_library"')
		expect(parameters).toEqual([ME, ME, ME, ITEM_ID])
	})

	it('answers 404 to someone who is not a member, and whose files the library is not added to', async () => {
		const env = await storedEnv()
		mockPool([[itemAccess(null, false)]])
		expect((await getLibraryItemContent(getRequest(), env)).status).toBe(404)
	})

	it('answers 404 for an item that does not exist', async () => {
		const env = await storedEnv()
		mockPool([[]])
		expect((await getLibraryItemContent(getRequest(), env)).status).toBe(404)
	})
})
