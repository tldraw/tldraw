import type { CDPSession, Page } from '@playwright/test'
import type { MemoryMeasurement } from './report'

declare const micro: typeof import('./cases')

interface AllocationNode {
	callFrame: { functionName: string }
	selfSize: number
	children: AllocationNode[]
}

function profileMicroBatch(fixture: ReturnType<typeof micro.prepare>, pairs: number) {
	if (typeof fixture.batch === 'function') fixture.batch(pairs)
	else fixture.batch.run()
}

// Playwright and browser callbacks allocate in the same isolate. Only count the
// synchronous benchmark stack. V8 has already weighted selfSize for sampling.
export function allocatedBytes(node: AllocationNode, inside = false): number {
	inside ||= node.callFrame.functionName === profileMicroBatch.name
	let bytes = inside ? node.selfSize : 0
	for (const child of node.children) bytes += allocatedBytes(child, inside)
	return bytes
}

async function liveHeap(session: CDPSession) {
	await session.send('HeapProfiler.collectGarbage')
	return (await session.send('Runtime.getHeapUsage')).usedSize
}

export async function measureMemory(
	page: Page,
	session: CDPSession,
	name: string,
	operationsPerSample: number,
	repeat: number
): Promise<MemoryMeasurement> {
	const fixture = await page.evaluateHandle((name) => micro.prepare(name), name)
	const single = await fixture.evaluate((f) =>
		typeof f.batch === 'function' ? undefined : f.batch.operationsPerSample
	)
	const setup = () =>
		fixture.evaluate((f) => {
			if (typeof f.batch !== 'function') f.batch.setup()
		})
	const check = () =>
		fixture.evaluate((f) => {
			if (typeof f.batch !== 'function') f.batch.check()
		})
	const pairs = operationsPerSample / 2
	const samplingInterval = 16 * 1024
	const samples = []
	try {
		for (let i = 0; i < 3; i++) {
			if (single) await setup()
			await fixture.evaluate(profileMicroBatch, pairs)
			if (single) await check()
		}
		for (let i = 0; i < repeat; i++) {
			// A mutation needs a reset between timing intervals. Profile one interval
			// so neither the reset nor its allocations enter the memory measurement.
			if (single) await setup()
			const heapBefore = await liveHeap(session)
			await session.send('HeapProfiler.startSampling', {
				samplingInterval,
				includeObjectsCollectedByMinorGC: true,
				includeObjectsCollectedByMajorGC: true,
			})
			await fixture.evaluate(profileMicroBatch, pairs)
			const { profile } = await session.send('HeapProfiler.stopSampling')
			const heapAfter = await liveHeap(session)
			if (single) await check()
			samples.push({ allocatedBytes: allocatedBytes(profile.head), heapBefore, heapAfter })
		}
		return { samplingInterval, operationsPerSample: single ?? operationsPerSample, samples }
	} finally {
		await fixture.evaluate((fixture) => fixture.dispose())
		await fixture.dispose()
	}
}
