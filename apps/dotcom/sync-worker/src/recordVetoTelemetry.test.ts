import { createComment, createCommentThread, TLPageId, toRichText } from '@tldraw/tlschema'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkFileRecords } from './authorizeFileRecord'
import { TLFileDurableObject } from './TLFileDurableObject'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))
vi.mock('@tldraw/sync-core', async (original) => ({
	...(await original<typeof import('@tldraw/sync-core')>()),
	TLSocketRoom: class {
		constructor(readonly options: any) {}
	},
}))

async function harness(saved = new Map<string, unknown>()) {
	const pending: Promise<unknown>[] = []
	const points: unknown[] = []
	const warnings: unknown[] = []
	const object = Object.assign(Object.create(TLFileDurableObject.prototype), {
		_documentInfo: { slug: 'file-id' },
		id: { toString: () => 'durable-object-id' },
		env: { WORKER_NAME: 'test-worker' },
		measure: { writeDataPoint: (point: unknown) => points.push(point) },
		state: {
			getWebSockets: () => [],
			waitUntil: (promise: Promise<unknown>) => pending.push(promise),
		},
		storage: {
			get: async (key: string) => saved.get(key),
			put: async (key: string, value: unknown) => {
				saved.set(key, value)
			},
		},
		sentry: {
			withScope: (fn: any) =>
				fn({ setExtras: (extras: unknown) => warnings.push(extras), setFingerprint: vi.fn() }),
			captureMessage: (message: string, level: string) => warnings.push({ message, level }),
		},
		getStorage: async () => ({}),
		maybeAssociateFileAssets: vi.fn(),
	})
	const { options } = await object.getRoom()
	const check = options.onBeforeCommit as typeof checkFileRecords
	points.length = 0
	return {
		object,
		check,
		points,
		warnings,
		flush: async () => {
			await Promise.all(pending)
		},
	}
}
function point(reason: string, count = 1) {
	return {
		blobs: ['record_vetoed', 'test-worker', 'push', 'reject', reason],
		indexes: ['durable-object-id'],
		doubles: [count],
	}
}

const pageId = 'page:test' as TLPageId
const thread = createCommentThread({ pageId, anchor: { type: 'page' }, createdBy: 'alice' })
const comment = createComment({
	pageId,
	threadId: thread.id,
	authorId: 'alice',
	body: toRichText('Hello'),
})
const context = { userId: 'alice', get: () => undefined }
// A client hard-delete of a thread, which the comment check rejects.
const rejectedDiff = { added: {}, updated: {}, removed: { [thread.id]: thread } }
const reason = checkFileRecords(rejectedDiff, context)!.reason

afterEach(() => {
	vi.useRealTimers()
	vi.restoreAllMocks()
})

describe('file room rejected push telemetry', () => {
	it('counts rejections by reason, indexed by room, and warns once', async () => {
		vi.useFakeTimers()
		const h = await harness()
		expect(h.check(rejectedDiff, context)).toEqual({ reason })
		expect(h.check(rejectedDiff, context)).toEqual({ reason })
		expect(h.points).toEqual([])
		await h.flush()
		expect(h.points).toEqual([point(reason, 2)])
		expect(h.warnings).toEqual([
			{
				durableObjectId: 'durable-object-id',
				slug: 'file-id',
				typeName: 'push',
				operation: 'reject',
				shapeType: reason,
			},
			{ message: 'File record vetoed', level: 'warning' },
		])
	})

	it('batches a thousand rejections and resets the queue for the next push', async () => {
		vi.useFakeTimers()
		const h = await harness()
		const waitUntil = vi.spyOn(h.object.state, 'waitUntil')
		for (let i = 0; i < 1000; i++) h.check(rejectedDiff, context)
		expect(waitUntil).toHaveBeenCalledTimes(1)
		await h.flush()
		expect(h.points).toEqual([point(reason, 1000)])
		h.check(rejectedDiff, context)
		await h.flush()
		expect(h.points).toEqual([point(reason, 1000), point(reason)])
	})

	it('schedules nothing for an allowed push', async () => {
		vi.useFakeTimers()
		const h = await harness()
		const waitUntil = vi.spyOn(h.object.state, 'waitUntil')
		expect(
			h.check({ added: { [comment.id]: comment }, updated: {}, removed: {} }, context)
		).toBeNull()
		await h.flush()
		expect(h.points).toEqual([])
		expect(waitUntil).not.toHaveBeenCalled()
	})

	it('retains the warning cooldown across hibernation and permits a later boot warning', async () => {
		vi.useFakeTimers()
		const saved = new Map<string, unknown>()
		for (const [minutes, expected] of [
			[0, 2],
			[5, 0],
			[61, 2],
		]) {
			vi.setSystemTime(new Date('2026-01-01T00:00:00Z').getTime() + minutes * 60_000)
			const h = await harness(saved)
			h.check(rejectedDiff, context)
			await h.flush()
			expect(h.warnings).toHaveLength(expected)
		}
	})

	it('keeps the rejection when analytics, storage, or Sentry fail', async () => {
		vi.useFakeTimers()
		for (const dependency of ['analytics', 'storage', 'sentry']) {
			const h = await harness()
			const fail = () => {
				throw new Error('telemetry unavailable')
			}
			if (dependency === 'analytics') h.object.measure.writeDataPoint = fail
			if (dependency === 'storage') h.object.storage.put = fail
			if (dependency === 'sentry') h.object.sentry.captureMessage = fail
			expect(h.check(rejectedDiff, context)).toEqual({ reason })
			await expect(h.flush()).resolves.toBeUndefined()
		}
	})
})
