import {
	InMemorySyncStorage,
	TLSyncRoom,
	getNetworkDiff,
	getTlsyncProtocolVersion,
	type RecordOp,
	type TLPushRequest,
	type TLSocketServerSentEvent,
} from '@tldraw/sync'
import {
	Box,
	Editor,
	type TLEditorSnapshot,
	type TLRecord,
	type TLShape,
	type TLShapeId,
	Vec,
	atom,
	computed,
	createShapeId,
	createTLStore,
	defaultBindingUtils,
	defaultShapeUtils,
	getArrowInfo,
	keyedSelector,
	objectMapKeys,
	react,
	registerDefaultSideEffects,
	transact,
} from 'tldraw'
import { connectPairs, moveHub, moveInRing, stackPairs } from './arrows'
import {
	cameraSample,
	createOnPage,
	reparentFromFrame,
	shapeOperations,
	shapeSample,
	snappingSample,
} from './editor'
import { createStrokes, resizeStrokes, rotatedBounds, strokeHits } from './freehand'
import { createBatch, measure, type Batch, type SingleSample } from './measure'

type Benchmark = (cleanup: Array<() => void>) => Batch | SingleSample
const utils = { shapeUtils: defaultShapeUtils, bindingUtils: defaultBindingUtils }

function movesFor(id: TLShapeId) {
	return [10, 0].map((x) => ({ id, type: 'geo' as const, x }))
}

function createEditor(cleanup: Array<() => void>, capacity = 4000) {
	const container = document.body.appendChild(document.createElement('div'))
	cleanup.push(() => container.remove())
	const editor = new Editor({
		...utils,
		store: createTLStore(utils),
		tools: [],
		options: { maxShapesPerPage: Math.max(4000, capacity) },
		getContainer: () => container,
	})
	cleanup.push(() => editor.dispose())
	editor.disposables.add(registerDefaultSideEffects(editor))
	return editor
}

function createGrid(editor: Editor, size: number) {
	// V8 can internalize concatenated strings mid-run, changing the cost of ID
	// comparisons by 10× in deselect. Start with internalized keys for every board.
	const keys: Record<TLShapeId, true> = {}
	for (let i = 0; i < size; i++) keys[createShapeId('micro' + i)] = true
	const ids = objectMapKeys(keys)
	editor.createShapes(
		ids.map((id, i) => ({
			id,
			type: 'geo',
			x: (i % 10) * 120,
			y: Math.floor(i / 10) * 120,
			props: { w: 100, h: 100, fill: 'solid' },
		}))
	)
	if (editor.getCurrentPageShapeIds().size !== size) throw Error('Unexpected board size')
	editor.clearHistory()
	return ids
}

function onBoard(
	size: number,
	setup: (editor: Editor, ids: TLShapeId[]) => Batch | SingleSample,
	capacity = size + 1
): Benchmark {
	return (cleanup) => {
		const editor = createEditor(cleanup, capacity)
		const ids = createGrid(editor, size)
		const batch = setup(editor, ids)
		// No animation frame runs between synchronous edits. Squashing the initial grid
		// together with thousands of updates can dominate editor disposal.
		editor.store._flushHistory()
		return batch
	}
}

const cases: Record<string, Benchmark> = {}
function register(
	group: string,
	unit: string,
	sizes: number[],
	benchmarks: (size: number) => Record<string, Benchmark>
) {
	for (const size of sizes) {
		for (const [name, benchmark] of Object.entries(benchmarks(size))) {
			cases[group + ' / ' + name + ' / ' + size + ' ' + unit + (size === 1 ? '' : 's')] = benchmark
		}
	}
}

register('state', 'signal', [1000, 10000, 100000], (size) => ({
	'invalidate and read computed values'() {
		const source = atom('source', 1)
		const values = Array.from({ length: size }, () => computed('double', () => source.get() * 2))
		return createBatch([0, size * 2], (i) => {
			source.set(i)
			let sum = 0
			for (const value of values) sum += value.get()
			return sum
		})
	},
	'update atoms and flush a reaction'(cleanup) {
		const atoms = Array.from({ length: size }, () => atom('value', 1))
		let sum = 0
		cleanup.push(
			react('sum', () => {
				sum = 0
				for (const a of atoms) sum += a.get()
			})
		)
		return createBatch([0, size], (i) => {
			transact(() => {
				for (const a of atoms) a.set(i)
			})
			return sum
		})
	},
}))

// Readers modelled on useValue: a computed per reader, with an effect listening to it.
function keyReaders(
	size: number,
	cleanup: Array<() => void>,
	readFor: (index: number) => () => boolean
) {
	let lastTrue = -1
	for (let i = 0; i < size; i++) {
		const read = computed('reader', readFor(i))
		cleanup.push(
			react('reader', () => {
				if (read.get()) lastTrue = i
			})
		)
	}
	return () => lastTrue
}

register('state', 'reader', [1000, 10000], (size) => {
	const targets = [1, size - 1]
	function benchmark(useSelector: boolean): Benchmark {
		return (cleanup) => {
			const source = atom<number | null>('source', null)
			const selector = keyedSelector('test', () => source.get())
			cleanup.push(() => selector.dispose())
			const lastTrue = keyReaders(size, cleanup, (i) =>
				useSelector ? () => selector.has(i) : () => source.get() === i
			)
			return createBatch([targets[0], targets[1]], (input) => {
				source.set(targets[input])
				return lastTrue()
			})
		}
	}
	return {
		'change the active key, readers compare it': benchmark(false),
		'change the active key, readers use a keyed selector': benchmark(true),
		'read every key with nothing changed'(cleanup) {
			const source = atom<number | null>('source', 1)
			const selector = keyedSelector('test', () => source.get())
			cleanup.push(() => selector.dispose())
			return createBatch([1, 1], () => {
				let count = 0
				for (let i = 0; i < size; i++) if (selector.has(i)) count++
				return count
			})
		},
	}
})

const recordCounts = [1, 100, 1000, 10000]
register('store', 'shape', recordCounts, (size) => ({
	'put new shapes': storeWrite(size, 'insert'),
	'put changed shapes': storeWrite(size, 'update'),
	'remove shapes': storeWrite(size, 'remove'),
	snapshot: onBoard(size, (editor, ids) => {
		const targets = [ids[0], ids[size - 1]]
		return createBatch(
			[0, ((size - 1) % 10) * 120],
			(i) => (editor.store.getStoreSnapshot().store[targets[i]] as TLShape).x
		)
	}),
}))

function storeWrite(size: number, action: 'insert' | 'update' | 'remove'): Benchmark {
	return onBoard(size, (editor, ids) => {
		const original = ids.map((id) => editor.getShape(id)!)
		const changed = original.map((s) => ({ ...s, x: s.x + 10 }))
		// Independent stores let even a one-record put clear the clock resolution
		// without including the cost of reversing it or running editor side effects.
		const stores = Array.from({ length: Math.max(1, Math.ceil(512 / size)) }, () =>
			createTLStore(utils)
		)
		editor.disposables.add(() => {
			for (const store of stores) store.dispose()
		})
		return {
			operationsPerSample: stores.length,
			setup() {
				for (const store of stores) {
					store.remove(ids)
					if (action !== 'insert') store.put(original)
				}
			},
			run() {
				for (const store of stores) {
					if (action === 'remove') store.remove(ids)
					else store.put(action === 'insert' ? original : changed)
				}
			},
			check() {
				const expected = action === 'insert' ? original : changed
				for (const store of stores)
					for (let i = 0; i < size; i++) {
						if (store.get(ids[i]) !== (action === 'remove' ? undefined : expected[i]))
							throw Error('Unexpected store result after ' + action)
					}
			},
		}
	})
}

register('store', 'shape', recordCounts, (size) => {
	function validate(incremental: boolean) {
		return onBoard(size, (editor, ids) => {
			const originals = ids.map((id) => editor.getShape(id)!)
			const inputs = [10, 20].map((x) => originals.map((shape) => ({ ...shape, x })))
			const type = editor.store.schema.types.shape
			return createBatch([10 * size, 20 * size], (i) => {
				let sum = 0
				for (let j = 0; j < size; j++)
					sum += (type.validate(inputs[i][j], incremental ? originals[j] : undefined) as TLShape).x
				return sum
			})
		})
	}
	return { 'validate new shapes': validate(false), 'validate moved shapes': validate(true) }
})

// Every store write used to visit every reader of every type's queries, even when it changed no
// record of that type. Compare this case across revisions with `pnpm bench:micro --compare`.
register('store', 'shape', [1000, 10000], (size) => ({
	'write another record type with a shape query reader per shape': onBoard(size, (editor, ids) => {
		const stops: Array<() => void> = []
		editor.disposables.add(() => stops.forEach((stop) => stop()))
		const shapeIds = editor.store.query.ids('shape')
		const lastTrue = keyReaders(size, stops, (i) => () => shapeIds.get().has(ids[i]))
		const camera = editor.getCamera()
		return createBatch([size - 1, size - 1], (input) => {
			editor.store.put([{ ...camera, x: input + 1 }])
			return lastTrue()
		})
	}),
}))

register('sync', 'shape', recordCounts, (size) => ({
	'diff changed shapes': onBoard(size, (editor, ids) => {
		const original = ids.map((id) => editor.getShape(id)!)
		const diffs = [10, 20].map((dx) => ({
			added: {},
			removed: {},
			updated: Object.fromEntries(
				original.map((s) => [s.id, [s, { ...s, x: s.x + dx }]])
			) as Record<string, [TLRecord, TLRecord]>,
		}))
		return createBatch([size, size], (i) => Object.keys(getNetworkDiff(diffs[i])!).length)
	}),
	'push and broadcast prepared changes': onBoard(size, (editor, ids) => {
		const room = syncRoom(editor)
		const sender = room.connect('sender')
		const listener = room.connect('listener')
		const original = ids.map((id) => editor.getShape(id)!)
		const diffs = [10, 0].map((dx) =>
			Object.fromEntries<RecordOp<TLRecord>>(
				original.map((s) => [s.id, ['patch', { x: ['put', s.x + dx] }]])
			)
		)
		// End each sample at the original positions. Group small pushes under one clock read.
		const pushes = Array.from(
			{ length: 2 * Math.ceil(64 / size) },
			(_, i): TLPushRequest<TLRecord> => ({
				type: 'push',
				clientClock: 0,
				diff: diffs[i % 2],
			})
		)
		let clientClock = 0
		return {
			operationsPerSample: pushes.length,
			setup() {
				for (const push of pushes) push.clientClock = clientClock++
			},
			run() {
				// Keep one batch of replies alive at both heap readings.
				sender.sent.length = 0
				listener.sent.length = 0
				for (const push of pushes) {
					room.push('sender', push)
					sender.flush()
					listener.flush()
				}
			},
			check() {
				const commits = sender
					.messages()
					.filter((m) => m.type === 'push_result' && m.action === 'commit')
				const patches = listener.messages().filter((m) => m.type === 'patch')
				if (commits.length !== pushes.length) throw Error('Expected every push to commit')
				if (
					patches.length !== pushes.length ||
					patches.some((m) => Object.keys(m.diff).length !== size)
				)
					throw Error('Expected every push to broadcast all changed shapes')
			},
		}
	}),
}))

function syncRoom(editor: Editor) {
	const storage = new InMemorySyncStorage<TLRecord>({
		snapshot: {
			clock: 0,
			documents: editor.store
				.allRecords()
				.filter((r) => editor.store.scopedTypes.document.has(r.typeName))
				.map((state) => ({ state, lastChangedClock: 0 })),
			schema: editor.store.schema.serialize(),
		},
	})
	const room = new TLSyncRoom<TLRecord, undefined>({ schema: editor.store.schema, storage })
	editor.disposables.add(() => room.close())
	return {
		push(sessionId: string, message: TLPushRequest<TLRecord>) {
			void room.handleMessage(sessionId, message)
		},
		connect(sessionId: string) {
			// Serialize like a server socket would, so broadcasts pay for their wire format.
			const sent: string[] = []
			const socket = {
				sent,
				isOpen: true,
				sendMessage(message: TLSocketServerSentEvent<TLRecord>) {
					sent.push(JSON.stringify(message))
				},
				close() {
					socket.isOpen = false
				},
				flush() {
					// The room sends the first data message at once and starts a debounce timer.
					// _flushDataMessages doesn't clear it, so without this every push would
					// leave a pending timer behind and inflate both time and allocations.
					const session = room.sessions.get(sessionId)
					if (session && 'debounceTimer' in session && session.debounceTimer) {
						clearTimeout(session.debounceTimer)
					}
					room._flushDataMessages(sessionId)
				},
				messages() {
					return sent.flatMap((json) => {
						const message: TLSocketServerSentEvent<TLRecord> = JSON.parse(json)
						return message.type === 'data' ? message.data : [message]
					})
				},
			}
			room.handleNewSession({ sessionId, socket, meta: undefined, isReadonly: false })
			void room.handleMessage(sessionId, {
				type: 'connect',
				connectRequestId: sessionId,
				lastServerClock: 0,
				protocolVersion: getTlsyncProtocolVersion(),
				schema: room.serializedSchema,
			})
			return socket
		},
	}
}

register('editor', 'shape', [1000, 3000], (size) => {
	function benchmark(useSelector: boolean): Benchmark {
		return onBoard(size, (editor, ids) => {
			const stops: Array<() => void> = []
			editor.disposables.add(() => stops.forEach((stop) => stop()))
			const lastTrue = keyReaders(size, stops, (i) =>
				useSelector
					? () => editor.isShapeHovered(ids[i])
					: () => editor.getHoveredShapeId() === ids[i]
			)
			const targets = [1, size - 1]
			return createBatch([targets[0], targets[1]], (input) => {
				editor.setHoveredShape(ids[targets[input]])
				return lastTrue()
			})
		})
	}
	return {
		'hover with a reader per shape comparing the hovered id': benchmark(false),
		'hover with a reader per shape using isShapeHovered': benchmark(true),
		'check isShapeHovered for every shape with nothing changed': onBoard(size, (editor, ids) => {
			editor.setHoveredShape(ids[1])
			return createBatch([1, 1], () => {
				let count = 0
				for (const id of ids) if (editor.isShapeHovered(id)) count++
				return count
			})
		}),
	}
})

register('editor', 'shape', [100, 1000, 10000], (size) => ({
	'read shapes in separate rows': onBoard(size, (editor, ids) => {
		editor.updateShapes(ids.map((id, i) => ({ id, type: 'geo', y: i * 120 })))
		const shapes = ids.map((id) => editor.getShape(id)!).reverse()
		// The computed page accessor would serve a cache hit after the first iteration.
		return createBatch([1, 1], () => {
			const ordered = editor.getShapesInReadingOrder(shapes)
			return Number(
				ordered.length === size &&
					ordered[0].id === ids[0] &&
					ordered[size - 1].id === ids[size - 1]
			)
		})
	}),
	'deselect half': onBoard(size, (editor, ids) => {
		const remove = ids.filter((_, i) => i % 2 === 0)
		return {
			operationsPerSample: 1,
			setup() {
				editor.setSelectedShapes(ids)
				editor.clearHistory()
			},
			run() {
				editor.deselect(...remove)
			},
			check() {
				const kept = editor.getSelectedShapeIds()
				if (kept.length !== size / 2 || kept.some((id, i) => id !== ids[2 * i + 1]))
					throw Error('Unexpected remaining selection')
			},
		}
	}),
	'check a selected ancestor': onBoard(size, (editor, ids) => {
		const frames = ids.slice(-9)
		editor.deleteShapes(frames)
		editor.createShapes(
			frames.map((id, i) => ({
				id,
				type: 'frame',
				parentId: i ? frames[i - 1] : editor.getCurrentPageId(),
			}))
		)
		editor.setSelectedShapes([...ids.slice(0, -frames.length), frames[0]])
		return createBatch([1, 1], () => Number(editor.isAncestorSelected(frames[8])))
	}),
	'navigate from one selected shape': onBoard(size, (editor, ids) => {
		editor.updateViewportScreenBounds(new Box(0, 0, 1280, 720))
		return {
			operationsPerSample: 1,
			setup() {
				editor.select(ids[0])
				editor.clearHistory()
			},
			run() {
				editor.selectAdjacentShape('right')
			},
			check() {
				if (editor.getOnlySelectedShapeId() !== ids[1]) throw Error('Expected the right neighbor')
			},
		}
	}),
	'cached page bounds': onBoard(size, (editor, ids) =>
		createBatch([0, 120], (i) => editor.getShapePageBounds(ids[i])!.x)
	),
	'move and recompute page bounds': onBoard(size, (editor, [id]) => {
		const moves = movesFor(id)
		return createBatch([10, 0], (i) => {
			editor.updateShape(moves[i])
			return editor.getShapePageBounds(id)!.x
		})
	}),
	'move a bound shape and resolve the arrow': onBoard(size - 1, (editor, [id]) => {
		const arrow = createShapeId('arrow')
		editor.createShape({ id: arrow, type: 'arrow', props: { start: { x: -100, y: 50 } } })
		editor.createBinding({
			type: 'arrow',
			fromId: arrow,
			toId: id,
			props: {
				terminal: 'end',
				isExact: true,
				isPrecise: true,
				normalizedAnchor: { x: 0.5, y: 0.5 },
			},
		})
		const moves = movesFor(id)
		return createBatch([60, 50], (i) => {
			editor.updateShape(moves[i])
			return getArrowInfo(editor, arrow)!.end.handle.x
		})
	}),
	'hit a shape': onBoard(size, (editor, ids) => {
		const queries = [new Vec(50, 50), new Vec(170, 50)]
		return createBatch([1, 1], (i) => Number(editor.getShapeAtPoint(queries[i])?.id === ids[i]))
	}),
	'miss all shapes': onBoard(size, (editor) => {
		const queries = [new Vec(110, 110), new Vec(230, 110)]
		return createBatch([0, 0], (i) => Number(!!editor.getShapeAtPoint(queries[i])))
	}),
	'query spatial index': onBoard(size, (editor) => {
		const boxes = [new Box(0, 0, 470, 470), new Box(0, 0, 590, 590)]
		return createBatch([16, 25], (i) => editor.getShapeIdsInsideBounds(boxes[i]).size)
	}),
	'move and query spatial index': onBoard(size, (editor, [id]) => {
		const box = new Box(0, 0, 5, 5)
		const moves = movesFor(id)
		return createBatch([0, 1], (i) => {
			editor.updateShape(moves[i])
			return editor.getShapeIdsInsideBounds(box).size
		})
	}),
	'find all hits at a sparse point': onBoard(size, (editor, ids) => {
		const points = [new Vec(50, 50), new Vec(170, 50)]
		return createBatch([1, 1], (i) => {
			const hits = editor.getShapesAtPoint(points[i])
			return Number(hits.length === 1 && hits[0].id === ids[i])
		})
	}),
	'hit the top of an overlapping stack': onBoard(size, (editor, ids) => {
		editor.updateShapes(ids.map((id) => ({ id, type: 'geo', x: 0, y: 0 })))
		const points = [new Vec(30, 30), new Vec(70, 70)]
		return createBatch([1, 1], (i) =>
			Number(editor.getShapeAtPoint(points[i])?.id === ids[size - 1])
		)
	}),
	'order brush candidates': onBoard(size, (editor, ids) => {
		const boxes = [new Box(70, 70, 80, 80), new Box(190, 70, 80, 80)]
		return createBatch([1, 1], (i) => {
			const hits = editor.getSortedShapesInBounds(boxes[i])
			return Number(hits.length === 4 && hits[0].id === ids[i] && hits[3].id === ids[i + 11])
		})
	}),
	'move an unrelated shape and hit the selection': onBoard(size, (editor, ids) => {
		editor.select(ids[0])
		const point = new Vec(50, 50)
		const moves = movesFor(ids[10])
		return createBatch([1, 1], (i) => {
			editor.updateShape(moves[i])
			return Number(editor.getSelectedShapeAtPoint(point)?.id === ids[0])
		})
	}),
	'reparent a child outside its frame': onBoard(size - 1, (editor, ids) =>
		reparentFromFrame(editor, ids[0])
	),
}))

register('editor', 'shape', [100, 1000, 4000], (size) => ({
	'create 200 shapes on a populated page': onBoard(
		size - 20,
		(editor) => createOnPage(editor, size),
		size + 200
	),
}))

register('editor', 'shape', [100, 1000, 2000], (size) => ({
	'translate a selection with observed bounds': onBoard(size, (editor, ids) => {
		editor.setSelectedShapes(ids)
		const moves = [10, 0].map((dx) =>
			ids.map((id, i) => ({ id, type: 'geo' as const, x: (i % 10) * 120 + dx }))
		)
		let x = 0
		editor.disposables.add(
			react('observe selection', () => {
				x = editor.getSelectionPageBounds()!.x
				editor.getRenderingShapes()
			})
		)
		return createBatch([10, 0], (i) => {
			editor.updateShapes(moves[i])
			return x
		})
	}),
}))

function loadDocument(size: number, scene: 'rectangles' | 'diagram' | 'drawing'): Benchmark {
	return (cleanup) => {
		// Reusing the store across samples can retain geometry and subscriptions for the same IDs.
		const disposables: Array<() => void> = []
		function disposeEditor() {
			while (disposables.length) disposables.pop()!()
		}
		cleanup.push(disposeEditor)
		let editor = createEditor(disposables, size)
		const arrowCount = scene === 'diagram' ? size / 10 : 0
		const ids =
			scene === 'drawing'
				? createStrokes(editor, size, 'mouse')
				: createGrid(editor, size - arrowCount)
		const arrows = arrowCount
			? connectPairs(
					editor,
					Array.from(
						{ length: arrowCount },
						(_, i) => [ids[9 * i], ids[9 * i + 1]] as [TLShapeId, TLShapeId]
					)
				)
			: []
		const saved = JSON.stringify(editor.getSnapshot())
		let snapshot: TLEditorSnapshot
		let count = 0
		return {
			operationsPerSample: 1,
			setup() {
				disposeEditor()
				editor = createEditor(disposables, size)
				snapshot = JSON.parse(saved)
			},
			run() {
				editor.loadSnapshot(snapshot)
				const shapes = editor.getRenderingShapes()
				count = shapes.length
				// No canvas is mounted to force the first geometry read.
				for (const shape of shapes) editor.getShapePageBounds(shape.id)
			},
			check() {
				if (count !== size || !editor.getShapePageBounds(ids.at(-1)!))
					throw Error('Incomplete document')
				for (const [i, id] of arrows.entries()) {
					const bindings = editor.getBindingsFromShape(id, 'arrow')
					if (
						bindings.length !== 2 ||
						bindings.some(
							(b) =>
								b.toId !== ids[9 * i + (b.props.terminal === 'start' ? 0 : 1)] ||
								editor.getShape(id)!.index <= editor.getShape(b.toId)!.index
						)
					)
						throw Error('Unexpected arrow binding or stacking order')
				}
			},
		}
	}
}

register('documents', 'shape', [100, 1000, 10000], (size) => ({
	'load rectangles and resolve bounds': loadDocument(size, 'rectangles'),
	'load a bound arrow diagram and resolve bounds': loadDocument(size, 'diagram'),
}))
register('documents', 'shape', [100, 500, 1000], (size) => ({
	'load mouse strokes and resolve bounds': loadDocument(size, 'drawing'),
}))

register('freehand', 'shape', [100, 500, 1000], (size) => ({
	'first hit pass over mouse strokes': (cleanup) =>
		strokeHits(createEditor(cleanup), size, 'mouse', 'first'),
	'repeat hit pass over mouse strokes': (cleanup) =>
		strokeHits(createEditor(cleanup), size, 'mouse', 'repeat'),
	'first hit pass over pen strokes': (cleanup) =>
		strokeHits(createEditor(cleanup), size, 'pen', 'first'),
	'repeat hit pass over pen strokes': (cleanup) =>
		strokeHits(createEditor(cleanup), size, 'pen', 'repeat'),
	'recompute rotated stroke bounds': (cleanup) => rotatedBounds(createEditor(cleanup), size),
}))

register('freehand', 'shape', [10, 100, 300], (size) => ({
	'resize selected strokes': (cleanup) => resizeStrokes(createEditor(cleanup), size),
}))

register('editor', 'shape', [10, 50, 150], (size) => ({
	'snapping along a row after a target moves': (cleanup) =>
		snappingSample(createEditor(cleanup), size, 'row'),
	'snapping along a row during a drag': (cleanup) =>
		snappingSample(createEditor(cleanup), size, 'cached row'),
}))
register('editor', 'shape', [25, 256, 1024], (size) => ({
	'snapping on a grid after a target moves': (cleanup) =>
		snappingSample(createEditor(cleanup), size, 'grid'),
}))
register('editor', 'shape', [100, 1000, 3000], (size) => ({
	'snapping on a diagonal after a target moves': (cleanup) =>
		snappingSample(createEditor(cleanup), size, 'diagonal'),
}))

register('arrows', 'arrow', [10, 100, 500], (size) => ({
	'move one shape bound to every arrow': (cleanup) => moveHub(createEditor(cleanup), size, 'star'),
	'move one shape with four connections': (cleanup) => moveInRing(createEditor(cleanup), size),
	'stack pairs connected by arrows': (cleanup) => stackPairs(createEditor(cleanup), size),
}))

// Match the star cases by spoke count. Each spoke adds four arrows across the two rings.
register('arrows', 'arrow', [40, 400, 2000], (size) => ({
	'move the hub of two connected rings': (cleanup) =>
		moveHub(createEditor(cleanup), size / 4, 'two rings'),
}))

function shapeBatch(
	cleanup: Array<() => void>,
	size: number,
	op: (typeof shapeOperations)[number]
): SingleSample {
	// Group small edits under one clock read while keeping every input independent.
	const edits = Array.from({ length: Math.ceil(320 / size) }, () =>
		shapeSample(createEditor(cleanup, size), size, op)
	)
	return {
		operationsPerSample: edits.length,
		setup() {
			for (const edit of edits) edit.setup()
		},
		run() {
			for (const edit of edits) edit.run()
		},
		check() {
			for (const edit of edits) edit.check()
		},
	}
}

register('shapes', 'shape', [100, 1000, 10000], (size) =>
	Object.fromEntries(
		shapeOperations.map((op) => [op, (cleanup: Array<() => void>) => shapeBatch(cleanup, size, op)])
	)
)
register('camera', 'shape', [100, 1000, 3500], (size) => ({
	pan: (cleanup) => cameraSample(createEditor(cleanup), size, 'pan'),
	zoom: (cleanup) => cameraSample(createEditor(cleanup), size, 'zoom'),
}))

export const names = Object.keys(cases)
export function prepare(name: string) {
	const cleanup: Array<() => void> = []
	const dispose = () => {
		for (const fn of cleanup.reverse()) fn()
	}
	try {
		return { batch: cases[name](cleanup), dispose }
	} catch (error) {
		dispose()
		throw error
	}
}

export function run(name: string, repeat: number) {
	const fixture = prepare(name)
	try {
		return measure(repeat, fixture.batch)
	} finally {
		fixture.dispose()
	}
}
