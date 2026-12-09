import { TlaFile } from '@tldraw/dotcom-shared'
import { promiseWithResolve } from '@tldraw/utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteOgImage, enqueuePublishThumbnailRender } from '../routes/tla/ogImageQueue'
import { Environment } from '../types'
import { publishSnapshot, unpublishSnapshot } from './publishSnapshots'

vi.mock('../routes/tla/ogImageQueue', () => ({
	deleteOgImage: vi.fn(async () => {}),
	enqueuePublishThumbnailRender: vi.fn(async () => {}),
}))

beforeEach(() => {
	vi.clearAllMocks()
})

function file(partial: Partial<TlaFile>): TlaFile {
	return {
		id: 'f1',
		name: 'file',
		ownerName: '',
		thumbnail: '',
		shared: true,
		sharedLinkType: 'edit',
		published: false,
		lastPublished: 0,
		publishedSlug: 'slug-1',
		createdAt: 0,
		updatedAt: 0,
		isEmpty: false,
		isDeleted: false,
		createSource: null,
		owningGroupId: null,
		...partial,
	}
}

function makeEnv() {
	return {
		ROOMS: { get: vi.fn() },
		ROOM_SNAPSHOTS: {
			put: vi.fn(),
			delete: vi.fn(),
			list: vi.fn(
				async (): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }> => ({
					objects: [],
					truncated: false,
				})
			),
		},
		SNAPSHOT_SLUG_TO_PARENT_SLUG: { put: vi.fn(), delete: vi.fn() },
		TLDR_DOC: {
			idFromName: vi.fn(() => 'id'),
			get: vi.fn(() => ({ awaitPersist: vi.fn(async () => {}) })),
		},
	}
}

describe('publishSnapshot', () => {
	it('throws when no snapshot exists for the file', async () => {
		const env = makeEnv()
		env.ROOMS.get.mockResolvedValue(null)
		await expect(
			publishSnapshot(env as any as Environment, file({ id: 'f1' }), vi.fn())
		).rejects.toThrow('Snapshot not found for file f1')
		expect(env.SNAPSHOT_SLUG_TO_PARENT_SLUG.put).not.toHaveBeenCalled()
		expect(enqueuePublishThumbnailRender).not.toHaveBeenCalled()
	})

	it('puts the snapshot to KV and R2 on the happy path', async () => {
		const env = makeEnv()
		const persist = promiseWithResolve<void>()
		const awaitPersist = vi.fn(async () => persist)
		env.TLDR_DOC.get.mockReturnValue({ awaitPersist })
		env.ROOMS.get.mockResolvedValue({ blob: async () => new Blob(['x']), size: 1 })
		const publishing = publishSnapshot(
			env as any as Environment,
			file({ id: 'f1', publishedSlug: 'slug-1' }),
			vi.fn()
		)

		expect(awaitPersist).toHaveBeenCalledTimes(1)
		expect(awaitPersist).toHaveBeenCalledWith({ throwOnFailure: true })
		expect(env.ROOMS.get).not.toHaveBeenCalled()
		persist.resolve()
		await publishing
		expect(env.ROOMS.get).toHaveBeenCalledWith('app_rooms/f1')
		expect(env.SNAPSHOT_SLUG_TO_PARENT_SLUG.put).toHaveBeenCalledWith('slug-1', 'f1')
		expect(env.ROOM_SNAPSHOTS.put).toHaveBeenCalledTimes(2)
		expect(env.ROOM_SNAPSHOTS.put.mock.calls[0][0]).toBe('app_rooms/f1/slug-1')
		expect(env.ROOM_SNAPSHOTS.put.mock.calls[1][0]).toMatch(/^app_rooms\/f1\/slug-1\|/)

		for (const [, body] of env.ROOM_SNAPSHOTS.put.mock.calls) expect(await body.text()).toBe('x')
	})

	it('asks for the published OG thumbnail once the snapshot is published', async () => {
		const env = makeEnv()
		env.ROOMS.get.mockResolvedValue({ blob: async () => new Blob(['x']), size: 1 })
		const reportProblem = vi.fn()
		const finalPut = promiseWithResolve<void>()
		env.ROOM_SNAPSHOTS.put.mockResolvedValueOnce(undefined).mockReturnValueOnce(finalPut)
		const publishing = publishSnapshot(
			env as any as Environment,
			file({ id: 'f1', publishedSlug: 'slug-1' }),
			reportProblem
		)
		await vi.waitFor(() => expect(env.ROOM_SNAPSHOTS.put).toHaveBeenCalledTimes(2))
		expect(enqueuePublishThumbnailRender).not.toHaveBeenCalled()
		finalPut.resolve()
		await publishing
		expect(enqueuePublishThumbnailRender).toHaveBeenCalledOnce()
		expect(enqueuePublishThumbnailRender).toHaveBeenCalledWith(env, 'slug-1', reportProblem)
		expect(reportProblem).not.toHaveBeenCalled()
	})

	it('no-ops when publishedSlug is empty', async () => {
		const env = makeEnv()
		await publishSnapshot(env as any as Environment, file({ id: 'f1', publishedSlug: '' }), vi.fn())
		expect(env.TLDR_DOC.get).not.toHaveBeenCalled()
		expect(env.ROOMS.get).not.toHaveBeenCalled()
		expect(env.SNAPSHOT_SLUG_TO_PARENT_SLUG.put).not.toHaveBeenCalled()
		expect(env.ROOM_SNAPSHOTS.put).not.toHaveBeenCalled()
		expect(enqueuePublishThumbnailRender).not.toHaveBeenCalled()
	})

	it('propagates an awaitPersist rejection without writing to KV or R2', async () => {
		const env = makeEnv()
		const persistError = new Error('persist failed')
		const awaitPersist = vi.fn(async () => {
			throw persistError
		})
		env.TLDR_DOC.get.mockReturnValue({ awaitPersist })

		await expect(
			publishSnapshot(
				env as any as Environment,
				file({ id: 'f1', publishedSlug: 'slug-1' }),
				vi.fn()
			)
		).rejects.toThrow(persistError)

		expect(awaitPersist).toHaveBeenCalledWith({ throwOnFailure: true })
		expect(env.ROOMS.get).not.toHaveBeenCalled()
		expect(env.SNAPSHOT_SLUG_TO_PARENT_SLUG.put).not.toHaveBeenCalled()
		expect(env.ROOM_SNAPSHOTS.put).not.toHaveBeenCalled()
		expect(enqueuePublishThumbnailRender).not.toHaveBeenCalled()
	})
})

describe('unpublishSnapshot', () => {
	it('returns without touching KV/R2 when publishedSlug is empty', async () => {
		const env = makeEnv()
		await unpublishSnapshot(env as any as Environment, file({ publishedSlug: '' }))
		expect(env.SNAPSHOT_SLUG_TO_PARENT_SLUG.delete).not.toHaveBeenCalled()
		expect(env.ROOM_SNAPSHOTS.delete).not.toHaveBeenCalled()
		expect(deleteOgImage).not.toHaveBeenCalled()
	})

	it('deletes the mapping, the snapshot, and its history when publishedSlug is set', async () => {
		const env = makeEnv()
		env.ROOM_SNAPSHOTS.list
			.mockResolvedValueOnce({
				objects: [{ key: 'app_rooms/f1/slug-1' }, { key: 'app_rooms/f1/slug-1|t1' }],
				truncated: true,
				cursor: 'c1',
			})
			.mockResolvedValueOnce({
				objects: [{ key: 'app_rooms/f1/slug-1|t2' }],
				truncated: false,
			})
		await unpublishSnapshot(env as any as Environment, file({ id: 'f1', publishedSlug: 'slug-1' }))
		expect(env.SNAPSHOT_SLUG_TO_PARENT_SLUG.delete).toHaveBeenCalledWith('slug-1')
		expect(env.ROOM_SNAPSHOTS.list).toHaveBeenCalledWith({
			prefix: 'app_rooms/f1/slug-1',
			cursor: undefined,
		})
		expect(env.ROOM_SNAPSHOTS.list).toHaveBeenCalledWith({
			prefix: 'app_rooms/f1/slug-1',
			cursor: 'c1',
		})
		expect(env.ROOM_SNAPSHOTS.delete).toHaveBeenCalledTimes(1)
		expect(env.ROOM_SNAPSHOTS.delete).toHaveBeenCalledWith([
			'app_rooms/f1/slug-1',
			'app_rooms/f1/slug-1|t1',
			'app_rooms/f1/slug-1|t2',
		])
		// the published thumbnail depicts the snapshot being removed, so it goes with it
		expect(deleteOgImage).toHaveBeenCalledWith(env, { kind: 'published', slug: 'slug-1' })
	})
})
