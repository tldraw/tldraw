import { VIDEO_FRAME_SUFFIX, videoFrameObjectName } from '@tldraw/dotcom-shared'
import { TLAssetStore, fetch, uniqueId } from 'tldraw'
import { getCurrentFlags } from '../tla/utils/featureFlags'
import { loadLocalFile } from '../tla/utils/slurping'
import { USER_CONTENT_URL } from './config'
import { resolveUserContentImageUrl } from './resolveUserContentImageUrl'
import { getVideoFirstFrame } from './videoFirstFrame'

const MAX_R2_OBJECT_NAME_BYTES = 1024

// Assets are uploaded to and served from a separate tldrawusercontent worker (USER_CONTENT_URL).
// Same R2 bucket as before — the worker just adds auth gating and Cloudflare Image Transformations.
// For app files, a fileId query param triggers server-side write-access validation and DB association.
function getObjectName(file: File) {
	const namePrefix = `${uniqueId()}-`
	// Leaves room for a video's frame, which is stored under the video's name and a suffix.
	const maxFileNameLength = MAX_R2_OBJECT_NAME_BYTES - namePrefix.length - VIDEO_FRAME_SUFFIX.length
	return namePrefix + file.name.replace(/\W/g, '-').slice(0, maxFileNameLength)
}

export function multiplayerAssetStore(opts?: {
	getFileId?(): string
	getToken?(): Promise<string | undefined>
}) {
	const { getFileId, getToken } = opts ?? {}

	async function uploadObject(objectName: string, body: Blob, abortSignal?: AbortSignal) {
		const src = `${USER_CONTENT_URL}/${objectName}`
		const fileId = getFileId?.()
		const headers: Record<string, string> = {}
		if (fileId && getToken) {
			const token = await getToken()
			if (token && token !== 'not-logged-in') {
				headers['Authorization'] = `Bearer ${token}`
			}
		}
		const response = await fetch(
			fileId ? `${src}?${new URLSearchParams({ fileId }).toString()}` : src,
			{ method: 'POST', body, signal: abortSignal, headers }
		)

		if (!response.ok) {
			throw new Error(`Failed to upload asset: ${response.statusText}`)
		}

		return fileId ? { src, meta: { fileId } } : { src }
	}

	// A video's first frame, stored beside it for renderers that can't play a video (the headless
	// editor's thumbnails). Nothing in the app reads it, so a video without one is fine.
	async function uploadVideoFrame(objectName: string, video: File, abortSignal?: AbortSignal) {
		try {
			const frame = await getVideoFirstFrame(video)
			await uploadObject(videoFrameObjectName(objectName), frame, abortSignal)
		} catch (error) {
			if (!abortSignal?.aborted) console.warn("Could not save a video's first frame", error)
		}
	}

	return {
		upload: async (_asset, file, abortSignal?) => {
			const objectName = getObjectName(file)
			const result = await uploadObject(objectName, file, abortSignal)
			// Not awaited: the video is ready to use without it.
			if (file.type.startsWith('video/') && getCurrentFlags().video_first_frame?.enabled)
				void uploadVideoFrame(objectName, file, abortSignal)
			return result
		},

		async resolve(asset, context) {
			if (!asset.props.src) return null

			if (asset.props.src.startsWith('asset:')) {
				if (!asset.meta.hidden) {
					const res = await loadLocalFile(asset)
					if (res) {
						return res.url
					}
				} else {
					return asset.props.src
				}
			}

			return resolveUserContentImageUrl(asset, context)
		},
	} satisfies TLAssetStore
}
