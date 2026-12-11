import { useEffect, useReducer, useRef, useState } from 'react'
import { Editor, Tldraw, createShapeId, toRichText } from 'tldraw'
import 'tldraw/tldraw.css'
import { COLORS, FanOutOverlay, Mode, shortAtomLabel } from './overlay'
import { scanShapeOwners } from './owners'
import { FlushRecord, FlushRecorder } from './recorder'
import { buildFanOutReport } from './report'
import './fan-out-visualizer.css'

/*
Every change to tldraw's state is followed by a flush: the change walks everything that depends on
it, and each effect it reaches checks whether it needs to re-run. Effects that are reached but
don't re-run still cost a check, and they're invisible to tools that only highlight re-renders.
This page records each flush and draws it over the board.

- Live: shapes flash as flushes reach them.
- Replay: pauses recording and plays the buffer back in slow motion, one flush at a time. Each
  change travels from its source to every shape it reached.
- Heatmap: shades shapes by how many recorded flushes reached them.

Try hovering, selecting, brushing and dragging, then switch to replay.

The recorder uses `addFlushObserver`, an internal debugging hook in `@tldraw/state`. It records
names and counts only, and the overlay draws on a plain canvas outside tldraw's state, so neither
causes flushes of its own.

An effect is attributed to the shape whose React components hold it, found by walking React's
internal fiber tree (see `owners.ts`). Effects held by no shape's components are attributed by what
they depend on instead: store records and per-shape caches have the shape's id in their names, so
the recorder walks the effect's dependencies and stops at the first level that names a shape.
Effects that reach more than three shapes count as board-wide.

Copy report puts a text summary of the recorded flushes on the clipboard, written to hand to an
LLM: each kind of change, the effects it visits, which re-ran, and the chain of reads from the
change to each effect. For effects that didn't re-run, it names where the change stopped: the
first signal after the change that recomputed to the same value, found by comparing epochs the way
`whyAmIRunning` does.

Limitation: "re-ran" means scheduled to re-run in that flush.

The dev server serves this page at /fan-out-visualizer. It isn't an SDK example: it relies on an
internal hook and on React internals that can change with any release.
*/

export default function FanOutVisualizerPage() {
	const [editor, setEditor] = useState<Editor | null>(null)
	return (
		<div className="tldraw__editor">
			<Tldraw
				onMount={(editor) => {
					seedBoard(editor)
					setEditor(editor)
				}}
			/>
			{editor && <FanOutVisualizer editor={editor} />}
		</div>
	)
}

// A grid of 300 shapes, a quarter of them labelled, so fan-out across shapes is easy to see.
function seedBoard(editor: Editor) {
	if (editor.getCurrentPageShapeIds().size > 0) return
	const columns = 20
	const rows = 15
	editor.createShapes(
		Array.from({ length: columns * rows }, (_, i) => ({
			id: createShapeId('grid' + i),
			type: 'geo' as const,
			x: (i % columns) * 110,
			y: Math.floor(i / columns) * 90,
			props: { w: 80, h: 60, richText: toRichText(i % 4 === 0 ? String(i) : '') },
		}))
	)
	editor.zoomToFit({ animation: { duration: 0 } })
}

// The panel's state lives outside tldraw: it's React state, and the overlay draws with
// `requestAnimationFrame`.
function FanOutVisualizer({ editor }: { editor: Editor }) {
	const canvasRef = useRef<HTMLCanvasElement>(null)
	const [recorder] = useState(
		() =>
			new FlushRecorder(
				() => scanShapeOwners(editor.getContainer()),
				() => editor.getPath()
			)
	)
	const [copied, setCopied] = useState(false)
	const [overlay, setOverlay] = useState<FanOutOverlay | null>(null)
	const [, rerender] = useReducer((n: number) => n + 1, 0)

	useEffect(() => {
		const overlay = new FanOutOverlay(editor, canvasRef.current!, recorder)
		overlay.onReplayAdvance = rerender
		setOverlay(overlay)
		recorder.start()
		// The same report is on `window.__tldrawFanOut.report()`, for an agent driving the page with
		// Playwright or a browser extension.
		const report = () => buildFanOutReport(recorder.records, editor.getCurrentPageShapeIds().size)
		;(window as any).__tldrawFanOut = { report, recorder }
		// The panel re-renders at most ten times a second, however often the board flushes.
		let timeout: ReturnType<typeof setTimeout> | null = null
		const unsubscribe = recorder.subscribe(() => {
			timeout ??= setTimeout(() => {
				timeout = null
				rerender()
			}, 100)
		})
		return () => {
			unsubscribe()
			if (timeout) clearTimeout(timeout)
			recorder.stop()
			overlay.dispose()
			delete (window as any).__tldrawFanOut
		}
	}, [editor, recorder])

	const records = recorder.records
	const mode = overlay?.mode ?? 'live'
	const index = Math.min(overlay?.replayIndex ?? 0, Math.max(0, records.length - 1))
	const current = mode === 'replay' ? records[index] : records[records.length - 1]

	const setMode = (next: Mode) => {
		if (!overlay) return
		overlay.mode = next
		overlay.playing = false
		// Replay and heatmap read a fixed buffer.
		if (next === 'live') recorder.start()
		else recorder.stop()
		if (next === 'replay') {
			overlay.replayIndex = Math.max(0, records.length - 1)
			overlay.restartReplay()
		}
		rerender()
	}
	const goTo = (i: number) => {
		if (!overlay) return
		overlay.replayIndex = Math.max(0, Math.min(records.length - 1, i))
		overlay.restartReplay()
		rerender()
	}

	return (
		<>
			<canvas ref={canvasRef} className="fanout-canvas" />
			<div className="fanout-panel">
				<div className="fanout-title">Fan-out visualizer</div>
				<div className="fanout-row">
					{(['live', 'replay', 'heatmap'] as const).map((m) => (
						<button key={m} data-active={mode === m} onClick={() => setMode(m)}>
							{m === 'live' ? 'Live' : m === 'replay' ? 'Replay' : 'Heatmap'}
						</button>
					))}
				</div>
				<div className="fanout-row fanout-muted">
					<span>
						{recorder.isRecording ? '● Recording' : 'Paused'} · {records.length} flushes
					</span>
					<button
						onClick={() => {
							recorder.clear()
							rerender()
						}}
					>
						Clear
					</button>
					<button
						disabled={records.length === 0}
						onClick={async () => {
							const report = buildFanOutReport(records, editor.getCurrentPageShapeIds().size)
							await navigator.clipboard.writeText(report)
							setCopied(true)
							setTimeout(() => setCopied(false), 1500)
						}}
					>
						{copied ? 'Copied' : 'Copy report'}
					</button>
				</div>

				{mode === 'replay' && overlay && records.length > 0 && (
					<>
						<div className="fanout-row">
							<button onClick={() => goTo(0)}>⏮</button>
							<button onClick={() => goTo(index - 1)}>◀</button>
							<button
								onClick={() => {
									if (!overlay.playing && index >= records.length - 1) goTo(0)
									overlay.playing = !overlay.playing
									overlay.restartReplay()
									rerender()
								}}
							>
								{overlay.playing ? 'Pause' : 'Play'}
							</button>
							<button onClick={() => goTo(index + 1)}>▶</button>
							<select
								value={overlay.speed}
								onChange={(e) => {
									overlay.speed = Number(e.target.value)
									rerender()
								}}
							>
								<option value={0.25}>0.25×</option>
								<option value={0.5}>0.5×</option>
								<option value={1}>1×</option>
								<option value={3}>3×</option>
							</select>
						</div>
						<input
							type="range"
							min={0}
							max={records.length - 1}
							value={index}
							onChange={(e) => goTo(Number(e.target.value))}
						/>
					</>
				)}

				{current && mode !== 'heatmap' && <FlushSummary record={current} />}
				{mode === 'heatmap' && (
					<div className="fanout-muted">
						Shapes shaded by how many recorded flushes reached them. Orange: at least one re-ran.
					</div>
				)}

				<div className="fanout-legend">
					<span style={{ color: COLORS.checked }}>■ reached, skipped</span>
					<span style={{ color: COLORS.ran }}>■ re-ran</span>
					<span style={{ color: COLORS.rendered }}>■ re-rendered</span>
				</div>
			</div>
		</>
	)
}

function FlushSummary({ record }: { record: FlushRecord }) {
	let ran = 0
	let rendered = 0
	for (const outcome of record.shapes.values()) {
		if (outcome === 'ran') ran++
		if (outcome === 'rendered') rendered++
	}
	return (
		<div className="fanout-summary">
			<div>
				Flush #{record.index}: <code>{shortAtomLabel(record.atoms)}</code>
			</div>
			<div>
				Reached {record.visited} effects, {record.ran} re-ran
			</div>
			<div>
				Shapes: {record.shapes.size} reached, {ran} re-ran, {rendered} re-rendered
			</div>
			<div>
				Board-wide effects: {record.boardWide.visited} ({record.boardWide.ran} re-ran)
			</div>
			<div>
				Other effects: {record.other.visited} ({record.other.ran} re-ran)
			</div>
			{record.stops.length > 0 && (
				<div>
					Stopped at: <code>{record.stops[0][0]}</code> ({record.stops[0][1]} effects)
				</div>
			)}
			{record.ranNames.length > 0 && (
				<ul>
					{record.ranNames.slice(0, 5).map(([name, n]) => (
						<li key={name}>
							<code>{name}</code> ×{n}
						</li>
					))}
				</ul>
			)}
		</div>
	)
}
