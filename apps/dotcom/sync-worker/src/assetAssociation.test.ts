import { describe, expect, it, vi } from 'vitest'
import { AssetToReplace, collectAssetAssociationChanges, copyVideoFrame } from './assetAssociation'

const SLUG = 'file-slug-123'
const USER_CONTENT = 'https://tldrawusercontent.com'

function imageAsset(overrides: {
	id?: string
	src?: string | null
	fileId?: string | null
	type?: string
}) {
	return {
		typeName: 'asset',
		type: overrides.type ?? 'image',
		id: overrides.id ?? 'asset:1',
		props: { src: overrides.src },
		meta: overrides.fileId === undefined ? {} : { fileId: overrides.fileId },
	}
}

function collect(records: unknown[], skipObjectNames?: ReadonlySet<string>) {
	return collectAssetAssociationChanges(records, {
		slug: SLUG,
		userContentUrl: USER_CONTENT,
		skipObjectNames,
	})
}

describe('collectAssetAssociationChanges', () => {
	it('queues a copy for an asset from another file, preserving the file type suffix', () => {
		const { assetsToReplace, assetsToMigrate } = collect([
			imageAsset({ src: `${USER_CONTENT}/abc123-png`, fileId: 'other-file' }),
		])
		expect(assetsToMigrate).toEqual([])
		expect(assetsToReplace).toEqual([
			{
				assetId: 'asset:1',
				objectName: 'abc123-png',
				newObjectName: expect.stringMatching(/-png$/),
				newSrc: expect.stringMatching(new RegExp(`^${USER_CONTENT}/.*-png$`)),
			},
		])
		expect(assetsToReplace[0].newObjectName).not.toBe('abc123-png')
	})

	it('queues a copy for an unassociated asset without a file type suffix', () => {
		const { assetsToReplace } = collect([imageAsset({ src: `${USER_CONTENT}/abc123` })])
		expect(assetsToReplace).toHaveLength(1)
		expect(assetsToReplace[0].objectName).toBe('abc123')
	})

	it('migrates old-format urls for assets already associated with this file', () => {
		const { assetsToReplace, assetsToMigrate } = collect([
			imageAsset({ src: 'https://old-host.tldraw.com/uploads/abc123-png', fileId: SLUG }),
		])
		expect(assetsToReplace).toEqual([])
		expect(assetsToMigrate).toEqual([{ assetId: 'asset:1', newSrc: `${USER_CONTENT}/abc123-png` }])
	})

	it('leaves associated assets with current-format urls alone', () => {
		const result = collect([imageAsset({ src: `${USER_CONTENT}/abc123-png`, fileId: SLUG })])
		expect(result).toEqual({ assetsToReplace: [], assetsToMigrate: [] })
	})

	it('skips bookmark assets — their src is the bookmarked page url, not an upload', () => {
		const result = collect([
			imageAsset({ type: 'bookmark', src: 'https://example.com/products/melvin' }),
			imageAsset({ type: 'bookmark', src: 'https://example.com/page', fileId: SLUG }),
		])
		expect(result).toEqual({ assetsToReplace: [], assetsToMigrate: [] })
	})

	it('skips data: and missing srcs', () => {
		const result = collect([
			imageAsset({ src: 'data:image/png;base64,AAAA' }),
			imageAsset({ src: null }),
			imageAsset({ src: '' }),
		])
		expect(result).toEqual({ assetsToReplace: [], assetsToMigrate: [] })
	})

	it('skips object names R2 would reject', () => {
		const longName = 'a'.repeat(2000)
		const result = collect([
			imageAsset({ src: `https://example.com/${longName}` }),
			imageAsset({ src: 'https://example.com/trailing/' }),
		])
		expect(result).toEqual({ assetsToReplace: [], assetsToMigrate: [] })
	})

	it('does not migrate old-format urls whose object name R2 would reject', () => {
		const longName = 'a'.repeat(2000)
		const result = collect([
			imageAsset({ src: `https://old-host.tldraw.com/uploads/${longName}`, fileId: SLUG }),
		])
		expect(result).toEqual({ assetsToReplace: [], assetsToMigrate: [] })
	})

	it('skips object names a previous pass found missing from the bucket', () => {
		const { assetsToReplace } = collect(
			[
				imageAsset({ id: 'asset:1', src: `${USER_CONTENT}/gone-png` }),
				imageAsset({ id: 'asset:2', src: `${USER_CONTENT}/present-png` }),
			],
			new Set(['gone-png'])
		)
		expect(assetsToReplace.map((a) => a.assetId)).toEqual(['asset:2'])
	})

	it('ignores non-asset records', () => {
		const result = collect([
			{
				...imageAsset({ src: `${USER_CONTENT}/abc123-png`, fileId: 'other-file' }),
				typeName: 'shape',
			},
		])
		expect(result).toEqual({ assetsToReplace: [], assetsToMigrate: [] })
	})
})

describe('copyVideoFrame', () => {
	const [video] = collect([
		imageAsset({ type: 'video', src: `${USER_CONTENT}/abc123-holiday-mp4`, fileId: 'other-file' }),
	]).assetsToReplace

	/** An uploads bucket holding `names`. */
	function makeUploads(...names: string[]) {
		return {
			get: vi.fn(async (name: string) =>
				names.includes(name)
					? { body: `body of ${name}`, httpMetadata: { contentType: 'image/jpeg' } }
					: null
			),
			put: vi.fn(),
		}
	}
	/** `asset` rows: object name → the file it belongs to. The video's own row is on 'other-file'. */
	let assetRows: Record<string, string>
	beforeEach(() => {
		assetRows = { 'abc123-holiday-mp4': 'other-file', 'abc123-holiday-mp4-frame': 'other-file' }
	})
	const getObjectFileIds = vi.fn(async (names: string[]) => {
		return new Map(names.filter((n) => n in assetRows).map((n) => [n, assetRows[n]]))
	})
	const copy = (uploads: ReturnType<typeof makeUploads>, asset: AssetToReplace) =>
		copyVideoFrame(uploads as unknown as R2Bucket, getObjectFileIds, asset)

	it("copies a video's frame under the name of the video's copy", async () => {
		const uploads = makeUploads('abc123-holiday-mp4-frame')
		expect(await copy(uploads, video)).toBe(`${video.newObjectName}-frame`)
		expect(uploads.put.mock.calls).toEqual([
			[
				`${video.newObjectName}-frame`,
				'body of abc123-holiday-mp4-frame',
				{ httpMetadata: { contentType: 'image/jpeg' } },
			],
		])
	})

	it('copies nothing for a video with no frame saved', async () => {
		const uploads = makeUploads()
		expect(await copy(uploads, video)).toBe(null)
		expect(uploads.put).not.toHaveBeenCalled()
	})

	it("doesn't copy a frame that belongs to another file than its video", async () => {
		assetRows['abc123-holiday-mp4-frame'] = 'someone-elses-file'
		const uploads = makeUploads('abc123-holiday-mp4-frame')
		expect(await copy(uploads, video)).toBe(null)
		expect(uploads.get).not.toHaveBeenCalled()
	})

	it("doesn't copy a frame that has no asset row, as one uploaded without a file has none", async () => {
		delete assetRows['abc123-holiday-mp4-frame']
		const uploads = makeUploads('abc123-holiday-mp4-frame')
		expect(await copy(uploads, video)).toBe(null)
		expect(uploads.get).not.toHaveBeenCalled()
	})

	it("doesn't copy a frame when the video itself has no asset row", async () => {
		assetRows = { 'abc123-holiday-mp4-frame': 'other-file' }
		const uploads = makeUploads('abc123-holiday-mp4-frame')
		expect(await copy(uploads, video)).toBe(null)
	})

	it("doesn't look for an image's frame", async () => {
		const uploads = makeUploads('abc123-png-frame')
		const [image] = collect([imageAsset({ src: `${USER_CONTENT}/abc123-png` })]).assetsToReplace
		expect(await copy(uploads, image)).toBe(null)
		expect(uploads.get).not.toHaveBeenCalled()
	})

	it("doesn't ask R2 for a frame whose name would be too long", async () => {
		const uploads = makeUploads()
		expect(await copy(uploads, { ...video, objectName: 'a'.repeat(1024) })).toBe(null)
		expect(uploads.get).not.toHaveBeenCalled()
	})
})
