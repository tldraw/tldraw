import { videoFrameObjectName } from '@tldraw/dotcom-shared'
import { uniqueId } from '@tldraw/utils'
import { isValidR2ObjectName } from '@tldraw/worker-shared'

export interface AssetToReplace {
	objectName: string
	newObjectName: string
	newSrc: string
	assetId: string
	/** Set for a video, whose first frame may be stored beside it (see videoFrameObjectName). */
	isVideo?: true
}

export interface AssetToMigrate {
	assetId: string
	newSrc: string
}

/**
 * The uploads-bucket object name an asset's src points at, or null for assets the
 * association pass can never act on: bookmark assets (their src is the bookmarked page URL,
 * not an uploads object), non-http srcs, and object names R2 would reject. Shared with the
 * admin asset diagnostics so its `external` count matches what the pass actually skips.
 */
export function getUploadObjectName(asset: {
	type?: string
	props?: { src?: string | null }
}): string | null {
	if (asset.type === 'bookmark') return null
	const src = asset.props?.src
	if (!src || !src.startsWith('http')) return null
	const objectName = src.split('/').pop()
	if (!objectName || !isValidR2ObjectName(objectName)) return null
	return objectName
}

/**
 * Decides which asset records an association pass should act on. Assets `getUploadObjectName`
 * rejects are skipped entirely so the pass doesn't re-attempt them on every run; `skipObjectNames`
 * (objects a previous pass already found missing from the uploads bucket) only gates the copy
 * path — URL migration is a string rewrite and needs no R2 access.
 */
export function collectAssetAssociationChanges(
	records: Iterable<unknown>,
	{
		slug,
		userContentUrl,
		skipObjectNames,
	}: {
		slug: string
		userContentUrl: string
		skipObjectNames?: ReadonlySet<string>
	}
): { assetsToReplace: AssetToReplace[]; assetsToMigrate: AssetToMigrate[] } {
	const assetsToReplace: AssetToReplace[] = []
	const assetsToMigrate: AssetToMigrate[] = []
	for (const record of records) {
		if ((record as any).typeName !== 'asset') continue
		const asset = record as any
		const objectName = getUploadObjectName(asset)
		if (!objectName) continue
		const meta = asset.meta
		const src = asset.props.src

		// Migrate old-format HTTP URLs to tldrawusercontent.com (same R2 bucket, no copy needed)
		if (meta?.fileId === slug && !src.startsWith(userContentUrl)) {
			assetsToMigrate.push({
				assetId: asset.id,
				newSrc: `${userContentUrl}/${objectName}`,
			})
			continue
		}

		if (meta?.fileId === slug) continue
		if (skipObjectNames?.has(objectName)) continue

		const split = objectName.split('-')
		const fileType = split.length > 1 ? split.pop() : null
		const id = uniqueId()
		const newObjectName = fileType ? `${id}-${fileType}` : id
		assetsToReplace.push({
			objectName,
			newObjectName,
			assetId: asset.id,
			newSrc: `${userContentUrl}/${newObjectName}`,
			...(asset.type === 'video' ? { isVideo: true as const } : null),
		})
	}
	return { assetsToReplace, assetsToMigrate }
}

/** The file each named object's `asset` row says it belongs to. A name with no row is left out. */
export type GetObjectFileIds = (objectNames: string[]) => Promise<Map<string, string>>

/**
 * The name of a video's first frame, if one is saved and can be trusted, or null. Every reader of
 * frames goes through this.
 *
 * A frame counts only if its `asset` row names the same file as the video's. The upload route takes
 * any name not yet taken, without sign-in when no file is given, so anyone who has seen a video's src
 * could otherwise put a picture of their choosing at its frame's name.
 */
export async function findTrustedVideoFrame(
	videoObjectName: string,
	getObjectFileIds: GetObjectFileIds
): Promise<string | null> {
	const frameName = videoFrameObjectName(videoObjectName)
	// A video's own name can be as long as R2 allows, if it's from before names left room for this.
	if (!isValidR2ObjectName(frameName)) return null
	const fileIds = await getObjectFileIds([videoObjectName, frameName])
	const videoFileId = fileIds.get(videoObjectName)
	return videoFileId && fileIds.get(frameName) === videoFileId ? frameName : null
}

/**
 * Copies a video's first frame to go with the video's copy: it's found by the video's name, which is
 * new. Returns the copy's name, or null for an asset that isn't a video or has no trusted frame, which
 * includes every video uploaded before frames were.
 */
export async function copyVideoFrame(
	uploads: Pick<R2Bucket, 'get' | 'put'>,
	getObjectFileIds: GetObjectFileIds,
	{ isVideo, objectName, newObjectName }: AssetToReplace
): Promise<string | null> {
	if (!isVideo) return null
	const frameName = await findTrustedVideoFrame(objectName, getObjectFileIds)
	if (!frameName) return null
	const frame = await uploads.get(frameName)
	if (!frame) return null
	const newFrameName = videoFrameObjectName(newObjectName)
	await uploads.put(newFrameName, frame.body, { httpMetadata: frame.httpMetadata })
	return newFrameName
}
