import { useEffect, useRef } from 'react'
import { defineMessages, type TLLibraryId, useEditor, useToasts, useTranslation } from 'tldraw'
import type { LibrarySource } from '../lib/LibrarySource'

const messages = defineMessages({
	changeErrorTitle: {
		id: 'libraries.library-error.title',
		defaultMessage: "Couldn't change library",
	},
})

const DRAG_SLOP_SQUARED = 5 * 5
/** How long a dropped library rests in its new place before the list unfolds around it. */
const DROP_PAUSE_MS = 0

/** A library that moves, with the libraries inside it, which follow it in the list. */
interface Unit {
	id: TLLibraryId
	elements: HTMLElement[]
	/** Where it rests, within the scroller's content. */
	top: number
	height: number
}

/**
 * Lets the libraries that move in the document be dragged by their headers into a new order, in
 * the list inside `scroller`. Every library folds shut while one is dragged, so the list is short
 * enough to drop anywhere in it. Mouse only: touch and pen keep the menu's Move up and Move down.
 * Does nothing for a source without {@link LibrarySource.moveLibraryInDocumentTo}.
 */
export function useLibraryReorder(source: LibrarySource, scroller: HTMLElement | null) {
	const editor = useEditor()
	const msg = useTranslation()
	const { addToast } = useToasts()
	// In a ref, so a new toast function or language doesn't end a drag by re-running the effect.
	const showError = useRef(() => {})
	showError.current = () => addToast({ title: msg(messages.changeErrorTitle), severity: 'error' })

	useEffect(() => {
		if (!scroller || !source.moveLibraryInDocumentTo) return
		const moveTo = source.moveLibraryInDocumentTo.bind(source)
		const canMove = (id: TLLibraryId) =>
			source.can('moveLibraryUp', id) || source.can('moveLibraryDown', id)
		const idOf = (el: Element) => el.getAttribute('data-library-id') as TLLibraryId | null
		const isNested = (el: HTMLElement) =>
			el.style.getPropertyValue('--tlui-libraries-section-depth') !== ''
		const contentY = (clientY: number) =>
			clientY - scroller.getBoundingClientRect().top + scroller.scrollTop

		let pressed: { id: TLLibraryId; x: number; y: number; grabY: number } | null = null
		let drag: { units: Unit[]; from: number; to: number; grabY: number } | null = null
		// Ends the pause after a drop, when one is under way.
		let settle: (() => void) | null = null

		const getUnits = () => {
			const units: Unit[] = []
			let unit: Unit | null = null
			for (const el of scroller.querySelectorAll<HTMLElement>('.tlui-libraries-section')) {
				const id = idOf(el)
				if (!id) continue
				if (isNested(el)) {
					if (unit) unit.elements.push(el)
					continue
				}
				unit = canMove(id) ? { id, elements: [el], top: 0, height: 0 } : null
				if (unit) units.push(unit)
			}
			for (const unit of units) {
				const first = unit.elements[0].getBoundingClientRect()
				const last = unit.elements[unit.elements.length - 1].getBoundingClientRect()
				unit.top = contentY(first.top)
				unit.height = last.bottom - first.top
			}
			return units
		}

		const shift = (unit: Unit, y: number) => {
			for (const el of unit.elements) el.style.transform = y === 0 ? '' : `translateY(${y}px)`
		}

		const start = () => {
			if (!pressed) return
			// Folded first, as the units are measured where they rest in the folded list.
			scroller.setAttribute('data-reordering', '')
			const units = getUnits()
			const from = units.findIndex((unit) => unit.id === pressed!.id)
			if (from === -1 || units.length < 2) {
				scroller.removeAttribute('data-reordering')
				stop()
				return
			}
			for (const el of units[from].elements) el.setAttribute('data-reorder-dragging', '')
			drag = { units, from, to: from, grabY: pressed.grabY }
			editor.menus.clearOpenMenus()
		}

		const update = (clientY: number) => {
			if (!drag) return
			const { units, from } = drag
			const dragged = units[from]
			const last = units[units.length - 1]
			const y = Math.min(
				Math.max(contentY(clientY) - drag.grabY, units[0].top),
				last.top + last.height - dragged.height
			)
			shift(dragged, y - dragged.top)
			const others = units.filter((unit) => unit !== dragged)
			// A library gives way once the dragged one's leading edge passes its middle. Comparing
			// middles instead would never move one to the end: the clamp above stops the dragged
			// library's middle at the last one's.
			const to = others.filter((unit, index) => {
				const leadingEdge = index < from ? y : y + dragged.height
				return unit.top + unit.height / 2 < leadingEdge
			}).length
			drag.to = to
			others.forEach((unit, index) => {
				if (index < from && index >= to) shift(unit, dragged.height)
				else if (index >= from && index < to) shift(unit, -dragged.height)
				else shift(unit, 0)
			})
		}

		const release = () => {
			pressed = null
			window.removeEventListener('pointermove', onPointerMove)
			window.removeEventListener('pointerup', onPointerUp)
			window.removeEventListener('pointercancel', stop)
			window.removeEventListener('keydown', onKeyDown, true)
		}

		const unfold = () => {
			if (!drag) return
			for (const unit of drag.units) {
				shift(unit, 0)
				for (const el of unit.elements) el.removeAttribute('data-reorder-dragging')
			}
			scroller.removeAttribute('data-reordering')
			drag = null
		}

		const stop = () => {
			if (settle) settle()
			unfold()
			release()
		}

		const onPointerMove = (e: PointerEvent) => {
			if (!pressed) return
			if (!drag) {
				const dx = e.clientX - pressed.x
				const dy = e.clientY - pressed.y
				if (dx * dx + dy * dy < DRAG_SLOP_SQUARED) return
				start()
			}
			update(e.clientY)
		}

		const onPointerUp = () => {
			const dropped = drag
			if (!dropped) {
				stop()
				return
			}
			release()
			// The release would otherwise click the header it started on, folding the library.
			const swallow = (e: MouseEvent) => e.stopPropagation()
			window.addEventListener('click', swallow, { capture: true, once: true })
			editor.timers.setTimeout(() => window.removeEventListener('click', swallow, true), 0)

			const { units, from, to } = dropped
			const dragged = units[from]
			const others = units.filter((unit) => unit !== dragged)
			// Into the gap the others have left for it, where it rests until the list unfolds.
			let slotTop = dragged.top
			if (to < from) slotTop = others[to].top
			else if (to > from) slotTop = others[to - 1].top + others[to - 1].height - dragged.height
			shift(dragged, slotTop - dragged.top)

			const finish = () => {
				settle = null
				unfold()
				if (to !== from) {
					const before = to < others.length ? others[to].id : null
					moveTo(dragged.id, { before }).catch(() => showError.current())
				}
				// Unfolding the list again can leave the library dropped out of view.
				editor.timers.requestAnimationFrame(() => {
					const header = dragged.elements[0].firstElementChild
					if (header && header.scrollIntoView) header.scrollIntoView({ block: 'nearest' })
				})
			}
			settle = finish
			editor.timers.setTimeout(() => {
				if (settle === finish) finish()
			}, DROP_PAUSE_MS)
		}

		// Escape puts the library back, and closes nothing else.
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key !== 'Escape' || !drag) return
			e.preventDefault()
			e.stopPropagation()
			stop()
		}

		const onPointerDown = (e: PointerEvent) => {
			if (e.button !== 0 || e.pointerType !== 'mouse' || e.ctrlKey) return
			const target = e.target as Element
			const header = target.closest('.tlui-libraries-section > .tlui-libraries-panel__header')
			if (!header || target.closest('.tlui-libraries-panel__header-actions, input')) return
			const section = header.parentElement as HTMLElement
			const id = idOf(section)
			if (!id || isNested(section) || !canMove(id)) return
			stop()
			pressed = {
				id,
				x: e.clientX,
				y: e.clientY,
				grabY: e.clientY - header.getBoundingClientRect().top,
			}
			window.addEventListener('pointermove', onPointerMove)
			window.addEventListener('pointerup', onPointerUp)
			window.addEventListener('pointercancel', stop)
			window.addEventListener('keydown', onKeyDown, true)
		}

		scroller.addEventListener('pointerdown', onPointerDown)
		return () => {
			scroller.removeEventListener('pointerdown', onPointerDown)
			stop()
		}
	}, [source, scroller, editor])
}
