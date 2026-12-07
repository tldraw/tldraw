import { beforeEach, describe, expect, it, vi } from 'vitest'
import { handleUserAssetGet, handleUserAssetUpload } from './userAssetUploads'

describe('userAssetUploads', () => {
	const match = vi.fn()
	const putCache = vi.fn()

	beforeEach(() => {
		vi.clearAllMocks()
		match.mockResolvedValue(undefined)
		putCache.mockResolvedValue(undefined)
		vi.stubGlobal('caches', {
			default: {
				match,
				put: putCache,
			},
		})
	})

	describe('handleUserAssetGet', () => {
		it('rejects a 1025-byte multibyte key before calling R2', async () => {
			const bucket = {
				head: vi.fn(),
				get: vi.fn(),
				put: vi.fn(),
			}
			const response = await handleUserAssetGet({
				request: new Request('https://example.com/assets/too-long') as any,
				bucket,
				objectName: 'é'.repeat(512) + 'a',
				context: { waitUntil: vi.fn() } as any,
			})

			expect(response.status).toBe(400)
			expect(await response.json()).toEqual({ error: 'Invalid object name' })
			expect(bucket.get).not.toHaveBeenCalled()
			expect(match).not.toHaveBeenCalled()
		})

		it('reaches R2 for a 1024-byte key and handles its invalid-name error', async () => {
			const bucket = {
				head: vi.fn(),
				get: vi
					.fn()
					.mockRejectedValue(new Error('get: The specified object name is not valid. (10020)')),
				put: vi.fn(),
			}
			const response = await handleUserAssetGet({
				request: new Request('https://example.com/assets/test') as any,
				bucket,
				objectName: 'é'.repeat(512),
				context: { waitUntil: vi.fn() } as any,
			})

			expect(response.status).toBe(400)
			expect(await response.json()).toEqual({ error: 'Invalid object name' })
			expect(bucket.get).toHaveBeenCalledTimes(1)
		})
	})

	describe('handleUserAssetUpload', () => {
		it('rejects a 1025-byte multibyte key before calling R2', async () => {
			const bucket = {
				head: vi.fn(),
				get: vi.fn(),
				put: vi.fn(),
			}
			const response = await handleUserAssetUpload({
				body: null,
				headers: new Headers(),
				bucket,
				objectName: 'é'.repeat(512) + 'a',
			})

			expect(response.status).toBe(400)
			expect(await response.json()).toEqual({ error: 'Invalid object name' })
			expect(bucket.head).not.toHaveBeenCalled()
			expect(bucket.put).not.toHaveBeenCalled()
		})

		it('reaches R2 for a 1024-byte key and handles its invalid-name error', async () => {
			const bucket = {
				head: vi
					.fn()
					.mockRejectedValue(new Error('get: The specified object name is not valid. (10020)')),
				get: vi.fn(),
				put: vi.fn(),
			}
			const response = await handleUserAssetUpload({
				body: null,
				headers: new Headers(),
				bucket,
				objectName: 'é'.repeat(512),
			})

			expect(response.status).toBe(400)
			expect(await response.json()).toEqual({ error: 'Invalid object name' })
			expect(bucket.head).toHaveBeenCalledTimes(1)
			expect(bucket.put).not.toHaveBeenCalled()
		})
	})
})
