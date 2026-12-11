import type { Editor, TLShapeId } from 'tldraw'
import type { FlushRecord, FlushRecorder, Outcome } from './recorder'

export type Mode = 'live' | 'replay' | 'heatmap'

export const COLORS: Record<Outcome, string> = {
	checked: '#9aa0a6',
	ran: '#f59e0b',
	rendered: '#ef4444',
}
const RANK: Record<Outcome, number> = { checked: 0, ran: 1, rendered: 2 }

// How long live flashes last, and how long one flush takes to replay at 1x.
const LIVE_FADE_MS = 600
const REPLAY_MS = 1600

const SHAPE_ID = /shape:[\w-]+/
const easeOut = (t: number) => 1 - (1 - t) ** 3
const clamp01 = (t: number) => Math.max(0, Math.min(1, t))

interface Rect {
	x: number
	y: number
	w: number
	h: number
}

/**
 * Draws flush records over the editor on a plain canvas. Everything here reads editor state outside
 * any reactive context and writes nothing to it, so drawing never causes the flushes it shows.
 */
export class FanOutOverlay {
	mode: Mode = 'live'
	replayIndex = 0
	playing = false
	speed = 1
	onReplayAdvance: ((index: number) => void) | null = null

	private replayStart = performance.now()
	private frame = 0
	private dpr = 1
	private width = 0
	private height = 0
	private heat: {
		records: number
		first: number
		visits: Map<TLShapeId, number>
		ran: Map<TLShapeId, number>
	} | null = null
	private readonly resizeObserver: ResizeObserver

	constructor(
		private readonly editor: Editor,
		private readonly canvas: HTMLCanvasElement,
		private readonly recorder: FlushRecorder
	) {
		this.resizeObserver = new ResizeObserver(() => this.resize())
		this.resizeObserver.observe(canvas)
		this.resize()
		const loop = () => {
			this.draw()
			this.frame = requestAnimationFrame(loop)
		}
		this.frame = requestAnimationFrame(loop)
	}

	dispose() {
		cancelAnimationFrame(this.frame)
		this.resizeObserver.disconnect()
	}

	/** Restart the current flush's animation, for example after stepping or scrubbing. */
	restartReplay() {
		this.replayStart = performance.now()
	}

	private resize() {
		this.dpr = window.devicePixelRatio || 1
		this.width = this.canvas.clientWidth
		this.height = this.canvas.clientHeight
		this.canvas.width = Math.round(this.width * this.dpr)
		this.canvas.height = Math.round(this.height * this.dpr)
	}

	private rect(id: TLShapeId): Rect | null {
		const bounds = this.editor.getShapePageBounds(id)
		if (!bounds) return null
		const zoom = this.editor.getZoomLevel()
		const topLeft = this.editor.pageToViewport({ x: bounds.x, y: bounds.y })
		const rect = { x: topLeft.x, y: topLeft.y, w: bounds.w * zoom, h: bounds.h * zoom }
		const onScreen =
			rect.x + rect.w > 0 && rect.y + rect.h > 0 && rect.x < this.width && rect.y < this.height
		return onScreen ? rect : null
	}

	private draw() {
		const ctx = this.canvas.getContext('2d')
		if (!ctx) return
		ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
		ctx.clearRect(0, 0, this.width, this.height)
		if (this.mode === 'live') this.drawLive(ctx)
		else if (this.mode === 'replay') this.drawReplay(ctx)
		else this.drawHeatmap(ctx)
	}

	private ring(ctx: CanvasRenderingContext2D, r: Rect, outcome: Outcome, alpha: number, grow = 0) {
		ctx.globalAlpha = alpha
		ctx.strokeStyle = COLORS[outcome]
		ctx.lineWidth = outcome === 'checked' ? 1.5 : 3
		const pad = 3 + grow
		ctx.strokeRect(r.x - pad, r.y - pad, r.w + pad * 2, r.h + pad * 2)
		ctx.globalAlpha = 1
	}

	// Like React DevTools' "highlight updates", but including effects that were reached and skipped.
	private drawLive(ctx: CanvasRenderingContext2D) {
		const now = performance.now()
		const strongest = new Map<TLShapeId, { outcome: Outcome; alpha: number }>()
		const records = this.recorder.records
		for (let i = records.length - 1; i >= 0; i--) {
			const age = now - records[i].time
			if (age > LIVE_FADE_MS) break
			const alpha = 1 - age / LIVE_FADE_MS
			for (const [id, outcome] of records[i].shapes) {
				const prev = strongest.get(id)
				if (!prev || RANK[outcome] > RANK[prev.outcome]) strongest.set(id, { outcome, alpha })
			}
		}
		for (const [id, { outcome, alpha }] of strongest) {
			const r = this.rect(id)
			if (r) this.ring(ctx, r, outcome, alpha)
		}
	}

	private drawReplay(ctx: CanvasRenderingContext2D) {
		const records = this.recorder.records
		if (records.length === 0) return
		this.replayIndex = Math.min(this.replayIndex, records.length - 1)
		let t = (performance.now() - this.replayStart) / (REPLAY_MS / this.speed)
		if (t >= 1 && this.playing) {
			if (this.replayIndex < records.length - 1) {
				this.replayIndex++
				this.replayStart = performance.now()
				this.onReplayAdvance?.(this.replayIndex)
				t = 0
			} else {
				this.playing = false
				this.onReplayAdvance?.(this.replayIndex)
			}
		}
		this.drawFlush(ctx, records[this.replayIndex], clamp01(t))
	}

	// The change starts at its source (a shape whose record changed, or a node at the top of the
	// screen for anything else) and travels to each shape it reached. Nearer shapes are reached
	// first, which makes the spread readable; the order isn't the order effects actually ran in.
	private drawFlush(ctx: CanvasRenderingContext2D, record: FlushRecord, t: number) {
		const hub = { x: this.width / 2, y: 56 }
		const sourceShapes: Rect[] = []
		for (const name of record.atoms) {
			const id = name.match(SHAPE_ID)?.[0] as TLShapeId | undefined
			const r = id && this.rect(id)
			if (r) sourceShapes.push(r)
		}
		const sources = sourceShapes.length
			? sourceShapes.map((r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 }))
			: [hub]

		const targets: { r: Rect; outcome: Outcome; from: { x: number; y: number }; dist: number }[] =
			[]
		let maxDist = 1
		for (const [id, outcome] of record.shapes) {
			const r = this.rect(id)
			if (!r) continue
			const to = { x: r.x + r.w / 2, y: r.y + r.h / 2 }
			let from = sources[0]
			let dist = Infinity
			for (const s of sources) {
				const d = Math.hypot(s.x - to.x, s.y - to.y)
				if (d < dist) {
					dist = d
					from = s
				}
			}
			maxDist = Math.max(maxDist, dist)
			targets.push({ r, outcome, from, dist })
		}

		// Sources pulse first.
		const pulse = clamp01(t / 0.15)
		for (const r of sourceShapes) {
			ctx.globalAlpha = 1 - pulse * 0.5
			ctx.strokeStyle = '#3b82f6'
			ctx.lineWidth = 3
			ctx.strokeRect(
				r.x - 6 - pulse * 8,
				r.y - 6 - pulse * 8,
				r.w + 12 + pulse * 16,
				r.h + 12 + pulse * 16
			)
		}
		ctx.globalAlpha = 1

		for (const { r, outcome, from, dist } of targets) {
			const arrive = 0.15 + 0.55 * (dist / maxDist)
			const p = clamp01((t - 0.1) / (arrive - 0.1))
			const to = { x: r.x + r.w / 2, y: r.y + r.h / 2 }
			if (p < 1) {
				const e = easeOut(p)
				const x = from.x + (to.x - from.x) * e
				const y = from.y + (to.y - from.y) * e
				ctx.globalAlpha = 0.15
				ctx.strokeStyle = COLORS[outcome]
				ctx.lineWidth = 1
				ctx.beginPath()
				ctx.moveTo(from.x, from.y)
				ctx.lineTo(x, y)
				ctx.stroke()
				ctx.globalAlpha = 1
				ctx.fillStyle = COLORS[outcome]
				ctx.beginPath()
				ctx.arc(x, y, outcome === 'checked' ? 2.5 : 4, 0, Math.PI * 2)
				ctx.fill()
			} else {
				const since = clamp01((t - arrive) / 0.1)
				this.ring(ctx, r, outcome, 0.6 + 0.4 * (1 - since), (1 - since) * 6)
			}
		}

		if (!sourceShapes.length) this.drawHub(ctx, hub, record, pulse)
	}

	private drawHub(
		ctx: CanvasRenderingContext2D,
		hub: { x: number; y: number },
		record: FlushRecord,
		pulse: number
	) {
		const label = shortAtomLabel(record.atoms)
		ctx.font = '12px ui-monospace, monospace'
		const w = ctx.measureText(label).width + 20
		ctx.globalAlpha = 0.9
		ctx.fillStyle = '#1e293b'
		ctx.fillRect(hub.x - w / 2, hub.y - 14, w, 28)
		ctx.strokeStyle = '#3b82f6'
		ctx.lineWidth = 2 + (1 - pulse) * 3
		ctx.strokeRect(hub.x - w / 2, hub.y - 14, w, 28)
		ctx.globalAlpha = 1
		ctx.fillStyle = '#f8fafc'
		ctx.textAlign = 'center'
		ctx.textBaseline = 'middle'
		ctx.fillText(label, hub.x, hub.y)
	}

	private drawHeatmap(ctx: CanvasRenderingContext2D) {
		const records = this.recorder.records
		if (
			!this.heat ||
			this.heat.records !== records.length ||
			this.heat.first !== (records[0]?.index ?? -1)
		) {
			const visits = new Map<TLShapeId, number>()
			const ran = new Map<TLShapeId, number>()
			for (const record of records) {
				for (const [id, outcome] of record.shapes) {
					visits.set(id, (visits.get(id) ?? 0) + 1)
					if (outcome !== 'checked') ran.set(id, (ran.get(id) ?? 0) + 1)
				}
			}
			this.heat = { records: records.length, first: records[0]?.index ?? -1, visits, ran }
		}
		let max = 1
		for (const n of this.heat.visits.values()) max = Math.max(max, n)
		ctx.font = '11px ui-monospace, monospace'
		ctx.textAlign = 'center'
		ctx.textBaseline = 'middle'
		for (const [id, n] of this.heat.visits) {
			const r = this.rect(id)
			if (!r) continue
			const ran = this.heat.ran.get(id) ?? 0
			ctx.globalAlpha = 0.15 + 0.6 * Math.sqrt(n / max)
			ctx.fillStyle = ran > 0 ? COLORS.ran : '#64748b'
			ctx.fillRect(r.x, r.y, r.w, r.h)
			ctx.globalAlpha = 1
			if (r.w > 44 && r.h > 24) {
				ctx.fillStyle = '#0f172a'
				ctx.fillText(ran ? `${n} · ${ran} ran` : `${n}`, r.x + r.w / 2, r.y + r.h / 2)
			}
		}
	}
}

export function shortAtomLabel(atoms: string[]) {
	const names = atoms.map((a) => a.replace(/^store:/, ''))
	const shown = names.slice(0, 2).join(', ')
	return names.length > 2 ? `${shown} +${names.length - 2}` : shown || '(no atoms)'
}
