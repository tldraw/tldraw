import { readdirSync, readFileSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

// Integration test for migration 058, which gives every library item a fractional index. It runs
// the migrations before it, adds items, then runs 058 over them, in a throwaway database. Opt-in:
// set ZERO_CACHE_TEST_POSTGRES_URL (local dev stack:
// postgres://user:password@localhost:6543/postgres).
const CONNECTION_STRING = process.env.ZERO_CACHE_TEST_POSTGRES_URL

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations')
const INDEX_MIGRATION = '058_library_item_index.sql'
const MIGRATION_FILES = readdirSync(MIGRATIONS_DIR)
	.filter((f) => f.endsWith('.sql'))
	.sort()

const dbName = `tldraw_test_library_item_index_${process.pid}`

const describeMaybe = CONNECTION_STRING ? describe : describe.skip

describeMaybe('library_item index (058)', () => {
	let adminClient: pg.Client
	let client: pg.Client

	const run = async (filename: string) => {
		try {
			await client.query(readFileSync(join(MIGRATIONS_DIR, filename), 'utf8'))
		} catch (err) {
			throw new Error(`Migration ${filename} failed: ${(err as Error).message}`)
		}
	}

	const addItem = (id: string, libraryId: string, createdAt: number) =>
		client.query(
			`INSERT INTO library_item ("id", "libraryId", "contentKey", "createdBy", "createdAt", "updatedAt")
			 VALUES ($1, $2, $1, 'u1', $3, 0)`,
			[id, libraryId, createdAt]
		)

	const indexes = async (libraryId: string) =>
		(
			await client.query<{ id: string; index: string }>(
				`SELECT "id", "index" FROM library_item WHERE "libraryId" = $1 ORDER BY "index"`,
				[libraryId]
			)
		).rows

	beforeAll(async () => {
		adminClient = new pg.Client({ connectionString: CONNECTION_STRING })
		await adminClient.connect()
		await adminClient.query(`DROP DATABASE IF EXISTS "${dbName}"`)
		await adminClient.query(`CREATE DATABASE "${dbName}"`)
		const url = new URL(CONNECTION_STRING!)
		url.pathname = `/${dbName}`
		client = new pg.Client({ connectionString: url.toString() })
		await client.connect()
		for (const filename of MIGRATION_FILES.filter((f) => f < INDEX_MIGRATION)) await run(filename)

		await client.query(
			`INSERT INTO "user" ("id", "name", "email", "avatar", "color", "exportFormat", "exportTheme",
			   "exportBackground", "exportPadding", "createdAt", "updatedAt", "flags")
			 VALUES ('u1', 'u1', 'u1', '', '', 'png', 'auto', false, false, 0, 0, '')`
		)
		await client.query(`INSERT INTO "group" ("id", "name") VALUES ('g1', 'g1')`)
		for (const id of ['big', 'small']) {
			await client.query(
				`INSERT INTO library ("id", "name", "owningGroupId", "createdBy", "createdAt", "updatedAt")
				 VALUES ($1, $1, 'g1', 'u1', 0, 0)`,
				[id]
			)
		}
		// Past the 62 one-digit keys and into the two-digit ones, added out of order.
		for (let i = 69; i >= 0; i--) await addItem(`big-${i}`, 'big', 1000 + i)
		await addItem('small-b', 'small', 5)
		await addItem('small-a', 'small', 5)

		for (const filename of MIGRATION_FILES.filter((f) => f >= INDEX_MIGRATION)) await run(filename)
	})

	beforeEach(async () => {
		await client.query('BEGIN')
	})
	afterEach(async () => {
		await client.query('ROLLBACK')
	})
	afterAll(async () => {
		if (client) await client.end()
		if (adminClient) {
			await adminClient.query(`DROP DATABASE IF EXISTS "${dbName}"`)
			await adminClient.end()
		}
	})

	it("indexes each library's items in the order they were saved, from a1", async () => {
		// Read back in index order, which runs through '9', 'A' and 'a': this order holds only byte
		// by byte, as clients compare them, and not in a locale's collation.
		const big = await indexes('big')
		expect(big.map((row) => row.id)).toEqual(Array.from({ length: 70 }, (_, i) => `big-${i}`))
		expect(big.slice(0, 2).map((row) => row.index)).toEqual(['a1', 'a2'])
		expect(big.slice(60, 63).map((row) => row.index)).toEqual(['az', 'b00', 'b01'])
		expect(await indexes('small')).toEqual([
			{ id: 'small-a', index: 'a1' },
			{ id: 'small-b', index: 'a2' },
		])
	})

	it("finds a library's highest index, where the worker adds the next item", async () => {
		const { rows } = await client.query<{ index: string }>(
			`SELECT max("index") AS "index" FROM library_item WHERE "libraryId" = 'big'`
		)
		expect(rows[0].index).toBe('b08')
	})

	it('puts an item without an index, as a worker deployed before the column adds it, last', async () => {
		await addItem('no-index', 'small', 0)
		expect(await indexes('small')).toEqual([
			{ id: 'small-a', index: 'a1' },
			{ id: 'small-b', index: 'a2' },
			{ id: 'no-index', index: 'a2V' },
		])
	})

	it('gives each of several items inserted together without an index its own, in order', async () => {
		await client.query(
			`INSERT INTO library ("id", "name", "owningGroupId", "createdBy", "createdAt", "updatedAt")
			 VALUES ('empty', 'empty', 'g1', 'u1', 0, 0)`
		)
		await client.query(
			`INSERT INTO library_item ("id", "libraryId", "contentKey", "createdBy", "createdAt", "updatedAt")
			 VALUES ('e1', 'empty', 'e1', 'u1', 0, 0), ('e2', 'empty', 'e2', 'u1', 0, 0),
			        ('e3', 'empty', 'e3', 'u1', 0, 0)`
		)
		expect(await indexes('empty')).toEqual([
			{ id: 'e1', index: 'a1' },
			{ id: 'e2', index: 'a1V' },
			{ id: 'e3', index: 'a1VV' },
		])
	})

	it('keeps an index an insert gives', async () => {
		await client.query(
			`INSERT INTO library_item ("id", "libraryId", "index", "contentKey", "createdBy", "createdAt", "updatedAt")
			 VALUES ('given', 'big', 'c00', 'given', 'u1', 0, 0)`
		)
		expect((await indexes('big')).at(-1)).toEqual({ id: 'given', index: 'c00' })
	})

	it('puts an item moved without a new index, as a mutator deployed before the column moves it, last', async () => {
		await addItem('existing-last', 'small', 0)
		expect((await indexes('small')).at(-1)?.index).toBe('a2V')
		await client.query(`UPDATE library_item SET "libraryId" = 'small' WHERE "id" = 'big-0'`)
		expect((await indexes('small')).at(-1)).toEqual({ id: 'big-0', index: 'a2VV' })
	})

	it('keeps the index a move gives', async () => {
		await client.query(
			`UPDATE library_item SET "libraryId" = 'small', "index" = 'a3' WHERE "id" = 'big-1'`
		)
		expect((await indexes('small')).at(-1)).toEqual({ id: 'big-1', index: 'a3' })
	})

	it('refuses an index another item in the library has', async () => {
		await expect(
			client.query(`UPDATE library_item SET "index" = 'a1' WHERE "id" = 'small-b'`)
		).rejects.toThrow(/library_item_library_id_index_idx/)
	})

	it('replaces the libraryId index with a unique index on libraryId then index', async () => {
		const { rows } = await client.query(`
 SELECT idx.relname AS name, i.indisunique AS "unique",
 ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum,ord)
 JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum ORDER BY k.ord) AS columns
 FROM pg_index i JOIN pg_class idx ON idx.oid=i.indexrelid
 WHERE i.indrelid='public.library_item'::regclass
 AND idx.relname IN ('library_item_library_id_index_idx','library_item_library_id_idx')
 `)
		expect(rows).toEqual([
			{ name: 'library_item_library_id_index_idx', unique: true, columns: ['libraryId', 'index'] },
		])
	})
})
