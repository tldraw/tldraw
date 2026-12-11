import { addFlushObserver, type EffectScheduler } from '@tldraw/state'
import type { TLShapeId } from 'tldraw'

// What a flush did to an effect: reached it and found nothing changed, re-ran it, or re-ran it
// and so re-rendered a React component.
export type Outcome = 'checked' | 'ran' | 'rendered'

export interface EffectCount {
	visited: number
	ran: number
}

// The effects of one kind that a flush reached, with shape ids in their names replaced by
// `shape:*`, so that one effect per shape counts as one group.
export interface EffectGroup {
	name: string
	visited: number
	ran: number
	// How many shapes these effects belong to.
	shapes: number
	// Signal names from a changed atom down to one of these effects, through signals that changed
	// in the flush where possible.
	path: string[]
	// For effects that were visited but didn't re-run: the first signal after the change that
	// recomputed to the same value, so the change stopped there. Null if they all re-ran or it's
	// unknown.
	stoppedAt: string | null
}

export interface FlushRecord {
	index: number
	time: number
	// Names of the atoms whose change started the flush.
	atoms: string[]
	// What the user was doing, such as the active tool state.
	context: string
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
	// Every effect reached, grouped by name, most visited first.
	groups: EffectGroup[]
	// Where the change stopped for effects that didn't re-run, with how many effects stopped
	// there, most first.
	stops: [name: string, count: number][]
}

type Target = { kind: 'shapes'; ids: TLShapeId[] } | { kind: 'board' } | { kind: 'other' }

const SHAPE_ID = /shape:[\w-]+/g
// Effects that re-render React when they re-run: `useValue`, `track` and `useStateTracking`.
const RENDERS = /^(InnerShape|useValue\(|track\(|useStateTracking)/
const MAX_SHAPES_PER_EFFECT = 3
const MAX_DEPTH = 4
const MAX_NODES = 400

const RANK: Record<Outcome, number> = { checked: 0, ran: 1, rendered: 2 }
const MAX_PATH_DEPTH = 8

export function groupName(name: string) {
	return name.replace(SHAPE_ID, 'shape:*')
}

// The shortest chain of dependencies from one of the changed atoms down to the effect.
function pathFrom(changed: ReadonlySet<object>, effect: EffectScheduler<unknown>): string[] {
	const via = new Map<object, object | null>([[effect, null]])
	let level: any[] = [effect]
	for (let depth = 0; depth < MAX_PATH_DEPTH && level.length; depth++) {
		const next: any[] = []
		for (const node of level) {
			for (const parent of node.parents ?? []) {
				if (via.has(parent)) continue
				via.set(parent, node)
				if (changed.has(parent)) {
					const path: string[] = []
					for (let n: any = parent; n; n = via.get(n)) path.push(groupName(String(n.name)))
					return path
				}
				if (via.size < MAX_NODES) next.push(parent)
			}
		}
		level = next
	}
	return []
}

function changedSince(signal: any, epoch: number) {
	return typeof signal.lastChangedEpoch === 'number' && signal.lastChangedEpoch >= epoch
}

// The shortest chain from one of the changed atoms up to `from`, through signals that all changed
// in the flush.
function climbChanged(from: any, changed: ReadonlySet<object>, epoch: number): any[] | null {
	const via = new Map<object, object | null>([[from, null]])
	let level: any[] = [from]
	for (let depth = 0; depth <= MAX_PATH_DEPTH && level.length; depth++) {
		const next: any[] = []
		for (const node of level) {
			if (changed.has(node)) {
				const chain: any[] = []
				for (let n: any = node; n; n = via.get(n)) chain.push(n)
				return chain
			}
			for (const parent of node.parents ?? []) {
				if (via.has(parent) || !changedSince(parent, epoch)) continue
				via.set(parent, node)
				if (via.size < MAX_NODES) next.push(parent)
			}
		}
		level = next
	}
	return null
}

/**
 * Follows the change to an effect the way `whyAmIRunning` does, by comparing epochs. Walking up
 * from the effect, the first signal that changed in the flush is where the change came from; the
 * signal just below it, if that isn't the effect, recomputed and found the same value, so the
 * change stopped there.
 *
 * Flushes are settled after a microtask, so a later flush in the same task can make a signal look
 * changed here. Reaching a changed atom of this flush through changed signals guards against most
 * of that.
 */
function trace(
	changed: ReadonlySet<object>,
	epoch: number,
	effect: EffectScheduler<unknown>
): Pick<EffectGroup, 'path' | 'stoppedAt'> {
	const via = new Map<object, object | null>([[effect, null]])
	let level: any[] = [effect]
	for (let depth = 0; depth < MAX_PATH_DEPTH && level.length; depth++) {
		const next: any[] = []
		for (const node of level) {
			for (const parent of node.parents ?? []) {
				if (via.has(parent)) continue
				via.set(parent, node)
				const above = changedSince(parent, epoch) ? climbChanged(parent, changed, epoch) : null
				if (above) {
					const below: any[] = []
					for (let n: any = node; n; n = via.get(n)) below.push(n)
					return {
						path: [...above, ...below].map((n) => groupName(String(n.name))),
						stoppedAt: node === effect ? null : groupName(String(node.name)),
					}
				}
				if (via.size < MAX_NODES) next.push(parent)
			}
		}
		level = next
	}
	return { path: pathFrom(changed, effect), stoppedAt: null }
}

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
	atoms: ReadonlySet<object>
	// The earliest epoch among the changed atoms: signals that changed at or after it changed in
	// this flush.
	epoch: number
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
		private readonly describeContext: () => string = () => '',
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
				context: '',
				visited: effects.length,
				ran: 0,
				shapes: new Map(),
				boardWide: { visited: 0, ran: 0 },
				other: { visited: 0, ran: 0 },
				ranNames: [],
				groups: [],
				stops: [],
			}
			// Effects run after observers, so whether each one ran is only known once the flush is
			// over. Flushes are synchronous, so a microtask is after it.
			if (this.pending.length === 0) queueMicrotask(() => this.settle())
			this.pending.push({
				record,
				atoms: new Set(atoms),
				epoch: Math.min(...atoms.map((a) => a.lastChangedEpoch)),
				effects,
				before: effects.map((e) => e.scheduleCount),
			})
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
		// Read outside the flush: reading editor state from an observer could start computations.
		const context = pending.length ? this.describeContext() : ''
		for (const { record, atoms, epoch, effects, before } of pending) {
			record.context = context
			const ranNames = new Map<string, number>()
			const groups = new Map<
				string,
				EffectGroup & { owners: Set<TLShapeId>; checked: number; tracedChecked: boolean }
			>()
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
				const key = groupName(effect.name)
				let group = groups.get(key)
				if (!group) {
					// One effect's trace stands for the group: they're the same code per shape.
					const { path, stoppedAt } = trace(atoms, epoch, effect)
					group = {
						name: key,
						visited: 0,
						ran: 0,
						shapes: 0,
						path,
						stoppedAt: ran ? null : stoppedAt,
						owners: new Set(),
						checked: 0,
						tracedChecked: !ran,
					}
					groups.set(key, group)
				} else if (!ran && !group.tracedChecked) {
					group.tracedChecked = true
					const traced = trace(atoms, epoch, effect)
					group.path = traced.path
					group.stoppedAt = traced.stoppedAt
				}
				group.visited++
				if (ran) group.ran++
				else group.checked++
				if (target.kind === 'shapes') for (const id of target.ids) group.owners.add(id)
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
			const stops = new Map<string, number>()
			for (const group of groups.values()) {
				if (group.stoppedAt)
					stops.set(group.stoppedAt, (stops.get(group.stoppedAt) ?? 0) + group.checked)
			}
			record.stops = [...stops].sort((a, b) => b[1] - a[1])
			record.groups = [...groups.values()]
				.map(({ owners, checked: _checked, tracedChecked: _traced, ...group }) => ({
					...group,
					shapes: owners.size,
				}))
				.sort((a, b) => b.visited - a.visited)
			this.records.push(record)
		}
		if (this.records.length > this.capacity) {
			this.records.splice(0, this.records.length - this.capacity)
		}
		if (pending.length) this.emit()
	}
}
