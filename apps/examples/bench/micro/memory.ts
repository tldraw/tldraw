import type { Session } from 'node:inspector/promises'
import { getHeapStatistics } from 'node:v8'
import type { MemoryMeasurement } from './report'

type Benchmarks = typeof import('./cases')

interface AllocationNode {
	callFrame: { functionName: string }
	selfSize: number
	children: AllocationNode[]
}

function profileMicroBatch(fixture: ReturnType<Benchmarks['prepare']>, pairs: number) {
	if (typeof fixture.batch === 'function') fixture.batch(pairs)
	else fixture.batch.run()
}

// Exclude the profiler’s own allocations. V8 has already weighted selfSize for sampling.
export function allocatedBytes(node: AllocationNode, inside = false): number {
	inside ||= node.callFrame.functionName === profileMicroBatch.name
	let bytes = inside ? node.selfSize : 0
	for (const child of node.children) bytes += allocatedBytes(child, inside)
	return bytes
}

async function liveHeap(session: Session) {
	await session.post('HeapProfiler.collectGarbage')
	return getHeapStatistics().used_heap_size
}

// Release the profile before collecting the heap again. Its call tree can dwarf the edit.
async function stopSampling(session: Session) {
	const { profile } = await session.post('HeapProfiler.stopSampling')
	return allocatedBytes(profile.head)
}

export async function measureMemory(
	micro: Benchmarks,
	session: Session,
	name: string,
	operationsPerSample: number,
	repeat: number
): Promise<MemoryMeasurement> {
	const fixture = micro.prepare(name)
	const single = typeof fixture.batch === 'function' ? undefined : fixture.batch
	const pairs = operationsPerSample / 2
	const samplingInterval = 16 * 1024
	const sampling = {
		samplingInterval,
		includeObjectsCollectedByMinorGC: true,
		includeObjectsCollectedByMajorGC: true,
	}
	const samples = []
	try {
		for (let i = 0; i < 3; i++) {
			single?.setup()
			profileMicroBatch(fixture, pairs)
			single?.check()
		}
		for (let i = 0; i < repeat; i++) {
			// Reset mutations before profiling so their setup allocations stay out of the sample.
			single?.setup()
			const heapBefore = await liveHeap(session)
			await session.post('HeapProfiler.startSampling', sampling)
			profileMicroBatch(fixture, pairs)
			const bytes = await stopSampling(session)
			const heapAfter = await liveHeap(session)
			single?.check()
			samples.push({ allocatedBytes: bytes, heapBefore, heapAfter })
		}
		return {
			samplingInterval,
			operationsPerSample: single?.operationsPerSample ?? operationsPerSample,
			samples,
		}
	} finally {
		fixture.dispose()
	}
}
