import { addFlushObserver, type EffectScheduler } from '@tldraw/state'
import type { TLShapeId } from 'tldraw'

// What a flush did to an effect: reached it and found nothing changed, re-ran it, or re-ran it
// and so re-rendered a React component.
export type Outcome = 'checked' | 'ran' | 'rendered'

export interface EffectCount {
	visited: number
	ran: number
}

export interface FlushRecord {
	index: number
	time: number
	// Names of the atoms whose change started the flush.
	atoms: string[]
	visited: number
	ran: number
	// Strongest outcome per shape, for effects that belong to one to three shapes.
	shapes: Map<TLShapeId, Outcome>
	// Effects that depend on many shapes at once, such as culling or the selection bounds.
	boardWide: EffectCount
	// Effects with no shape in reach: UI, tools, the canvas itself.
	other: EffectCount
	// The effects that re-ran, by name, most frequent first.
	ranNames: [name: string, count: number][]
}

type Target = { kind: 'shapes'; ids: TLShapeId[] } | { kind: 'board' } | { kind: 'other' }

const SHAPE_ID = /shape:[\w-]+/g
// Effects that re-render React when they re-run: `useValue`, `track` and `useStateTracking`.
const RENDERS = /^(InnerShape|useValue\(|track\(|useStateTracking)/
const MAX_SHAPES_PER_EFFECT = 3
const MAX_DEPTH = 4
const MAX_NODES = 400

const RANK: Record<Outcome, number> = { checked: 0, ran: 1, rendered: 2 }

// An effect belongs to the shapes named by the nearest signals it depends on. Store records and
// per-shape caches carry the shape id in their names (`store:shape:abc`,
// `isShapeHovered(shape:abc)`), so walk the effect's parents level by level and stop at the first
// level that names any shape.
const targets = new WeakMap<object, Target>()
function attribute(effect: EffectScheduler<unknown>): Target {
	const cached = targets.get(effect)
	if (cached) return cached
	let target: Target = { kind: 'other' }
	let level = [...effect.parents] as any[]
	const seen = new Set<unknown>(level)
	for (let depth = 0; depth < MAX_DEPTH && level.length; depth++) {
		const ids = new Set<string>()
		for (const signal of level)
			for (const m of String(signal.name).matchAll(SHAPE_ID)) ids.add(m[0])
		if (ids.size) {
			target =
				ids.size <= MAX_SHAPES_PER_EFFECT
					? { kind: 'shapes', ids: [...ids] as TLShapeId[] }
					: { kind: 'board' }
			break
		}
		const next: any[] = []
		for (const signal of level) {
			for (const parent of signal.parents ?? []) {
				if (seen.size >= MAX_NODES) break
				if (!seen.has(parent)) {
					seen.add(parent)
					next.push(parent)
				}
			}
		}
		level = next
	}
	targets.set(effect, target)
	return target
}

interface Pending {
	record: FlushRecord
	effects: EffectScheduler<unknown>[]
	before: number[]
}

/**
 * Records every flush: which atoms changed, which effects the change reached, and which of those
 * re-ran. Recording keeps names and counts only, so the buffer never holds effects or values.
 */
export class FlushRecorder {
	readonly records: FlushRecord[] = []
	private nextIndex = 0
	private pending: Pending[] = []
	private stopObserving: (() => void) | null = null
	private listeners = new Set<() => void>()

	// Which shape's components hold each effect, rebuilt at most once a second while recording:
	// shapes mount and unmount as the camera moves.
	private owners = new WeakMap<object, TLShapeId>()
	private ownersScannedAt = -Infinity

	constructor(
		private readonly scanOwners: () => WeakMap<object, TLShapeId>,
		readonly capacity = 600
	) {}

	private ownerOf(effect: EffectScheduler<unknown>): TLShapeId | undefined {
		// A `useValue` effect isn't held by the component itself; the computed it reads is.
		return (
			this.owners.get(effect) ??
			(effect.parents.length === 1 ? this.owners.get(effect.parents[0]) : undefined)
		)
	}

	get isRecording() {
		return this.stopObserving !== null
	}

	start() {
		if (this.stopObserving) return
		this.stopObserving = addFlushObserver((atoms, visited) => {
			// Most flushes reach nothing (the pointer's velocity updates every frame, for example), and
			// would fill the buffer.
			if (visited.size === 0) return
			const effects = [...visited]
			const record: FlushRecord = {
				index: this.nextIndex++,
				time: performance.now(),
				atoms: atoms.map((a) => a.name),
				visited: effects.length,
				ran: 0,
				shapes: new Map(),
				boardWide: { visited: 0, ran: 0 },
				other: { visited: 0, ran: 0 },
				ranNames: [],
			}
			// Effects run after observers, so whether each one ran is only known once the flush is
			// over. Flushes are synchronous, so a microtask is after it.
			if (this.pending.length === 0) queueMicrotask(() => this.settle())
			this.pending.push({ record, effects, before: effects.map((e) => e.scheduleCount) })
		})
		this.emit()
	}

	stop() {
		this.stopObserving?.()
		this.stopObserving = null
		this.settle()
		this.emit()
	}

	clear() {
		this.records.length = 0
		this.emit()
	}

	subscribe(listener: () => void) {
		this.listeners.add(listener)
		return () => void this.listeners.delete(listener)
	}

	private emit() {
		for (const listener of this.listeners) listener()
	}

	private settle() {
		const pending = this.pending
		this.pending = []
		if (pending.length && performance.now() - this.ownersScannedAt > 1000) {
			this.owners = this.scanOwners()
			this.ownersScannedAt = performance.now()
		}
		for (const { record, effects, before } of pending) {
			const ranNames = new Map<string, number>()
			for (let i = 0; i < effects.length; i++) {
				const effect = effects[i]
				const ran = effect.scheduleCount > before[i]
				const outcome: Outcome = ran ? (RENDERS.test(effect.name) ? 'rendered' : 'ran') : 'checked'
				if (ran) {
					record.ran++
					ranNames.set(effect.name, (ranNames.get(effect.name) ?? 0) + 1)
				}
				const owner = this.ownerOf(effect)
				const target: Target = owner ? { kind: 'shapes', ids: [owner] } : attribute(effect)
				if (target.kind === 'shapes') {
					for (const id of target.ids) {
						const prev = record.shapes.get(id)
						if (!prev || RANK[outcome] > RANK[prev]) record.shapes.set(id, outcome)
					}
				} else {
					const count = target.kind === 'board' ? record.boardWide : record.other
					count.visited++
					if (ran) count.ran++
				}
			}
			record.ranNames = [...ranNames].sort((a, b) => b[1] - a[1])
			this.records.push(record)
		}
		if (this.records.length > this.capacity) {
			this.records.splice(0, this.records.length - this.capacity)
		}
		if (pending.length) this.emit()
	}
}
