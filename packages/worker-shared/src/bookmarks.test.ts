import { StatusError } from 'itty-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handleExtractBookmarkMetadataRequest } from './bookmarks'

// Mock dependencies
vi.mock('cloudflare-workers-unfurl', () => ({
	unfurl: vi.fn(),
}))

// Mock global fetch
const mockFetch = vi.fn()
Object.defineProperty(global, 'fetch', {
	value: mockFetch,
	writable: true,
})

// Mock crypto for image upload tests
Object.defineProperty(global, 'crypto', {
	value: { randomUUID: vi.fn(() => 'test-uuid-123') },
	writable: true,
})

// Import mocked modules
const { unfurl } = await import('cloudflare-workers-unfurl')

describe('bookmarks', () => {
	const mockRequest = {
		method: 'GET',
		query: { url: 'https://example.com' },
	} as any

	beforeEach(() => {
		vi.clearAllMocks()
		// Reset console.error mock
		vi.spyOn(console, 'error').mockImplementation(() => {})
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	describe('handleExtractBookmarkMetadataRequest', () => {
		it('rejects non-HTTP URLs before unfurling', async () => {
			const request = { ...mockRequest, query: { url: 'ftp://example.org/document' } }
			await expect(handleExtractBookmarkMetadataRequest({ request })).rejects.toMatchObject({
				status: 400,
				message: expect.stringContaining('Query parameters'),
			})
			expect(unfurl).not.toHaveBeenCalled()
		})

		it('successfully extracts metadata', async () => {
			const mockMetadata = {
				title: 'Test Page',
				description: 'A test page',
				image: 'https://example.com/image.jpg',
				favicon: 'https://example.com/favicon.ico',
			}

			vi.mocked(unfurl).mockResolvedValue({
				ok: true,
				value: mockMetadata,
			})

			const url = 'https://blog.example.org/article/42?source=board'
			const response = await handleExtractBookmarkMetadataRequest({
				request: { ...mockRequest, query: { url } },
			})
			expect(unfurl).toHaveBeenCalledExactlyOnceWith(url)
			const result = await response.json()

			expect(result).toEqual(mockMetadata)
			expect(response.status).toBe(200)
		})

		it('handles unfurl bad-param error', async () => {
			vi.mocked(unfurl).mockResolvedValue({
				ok: false,
				error: 'bad-param',
			})

			await expect(handleExtractBookmarkMetadataRequest({ request: mockRequest })).rejects.toThrow(
				new StatusError(400, 'Bad URL')
			)
		})

		it('handles unfurl failed-fetch error', async () => {
			vi.mocked(unfurl).mockResolvedValue({
				ok: false,
				error: 'failed-fetch',
			})

			await expect(handleExtractBookmarkMetadataRequest({ request: mockRequest })).rejects.toThrow(
				new StatusError(422, 'Failed to fetch URL')
			)
		})

		it('optimizes both bookmark images and preserves the other metadata', async () => {
			const metadata = {
				title: 'Test Page',
				description: 'Read more',
				author: 'Ada',
				image: 'https://example.com/image.jpg',
				favicon: 'https://example.com/favicon.ico',
			}
			vi.mocked(unfurl).mockResolvedValue({ ok: true, value: { ...metadata } })
			mockFetch.mockImplementation(
				async () => new Response('image', { headers: { 'content-type': 'image/jpeg' } })
			)
			const uploadImage = vi.fn(
				async (_headers: Headers, _body: ReadableStream | null, name: string) =>
					`https://cdn.example.com/${name}`
			)
			const response = await handleExtractBookmarkMetadataRequest({
				request: { ...mockRequest, method: 'POST' },
				uploadImage,
			})
			expect(response.status).toBe(200)
			expect(mockFetch).toHaveBeenCalledTimes(2)
			for (const [url, width] of [
				[metadata.image, 600],
				[metadata.favicon, 64],
			]) {
				expect(mockFetch).toHaveBeenCalledWith(
					url,
					expect.objectContaining({
						headers: { 'user-agent': expect.stringMatching(/^tldraw-bot\//) },
						cf: { image: expect.objectContaining({ width }) },
					})
				)
			}
			expect(uploadImage).toHaveBeenCalledTimes(2)
			expect(await response.json()).toEqual({
				...metadata,
				image: 'https://cdn.example.com/bookmark-image-test-uuid-123',
				favicon: 'https://cdn.example.com/bookmark-favicon-test-uuid-123',
			})
		})

		it('skips image processing when URLs are not present', async () => {
			const metadataWithoutImages = { title: 'Test Page' }
			vi.mocked(unfurl).mockResolvedValue({
				ok: true,
				value: metadataWithoutImages,
			})

			const mockUploadImage = vi.fn()
			const request = { ...mockRequest, method: 'POST' }

			await handleExtractBookmarkMetadataRequest({
				request,
				uploadImage: mockUploadImage,
			})

			expect(mockFetch).not.toHaveBeenCalled()
			expect(mockUploadImage).not.toHaveBeenCalled()
		})

		it('handles image processing failures gracefully', async () => {
			const mockMetadata = {
				title: 'Test Page',
				image: 'https://example.com/image.jpg',
				favicon: 'https://example.com/favicon.ico',
			}

			vi.mocked(unfurl).mockResolvedValue({
				ok: true,
				value: { ...mockMetadata },
			})

			mockFetch.mockResolvedValue({ ok: false, status: 404 })

			const mockUploadImage = vi.fn()
			const request = { ...mockRequest, method: 'POST' }

			const response = await handleExtractBookmarkMetadataRequest({
				request,
				uploadImage: mockUploadImage,
			})

			expect(mockFetch.mock.calls.map(([url]) => url).sort()).toEqual([
				mockMetadata.favicon,
				mockMetadata.image,
			])
			expect(mockUploadImage).not.toHaveBeenCalled()
			expect(response.status).toBe(200)
			const result = await response.json()
			expect(result).toEqual(mockMetadata)
		})
	})
})
