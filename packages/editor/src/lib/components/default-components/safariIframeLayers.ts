import { Component, RefObject } from 'react'

interface SafariSlotBatchProps {
	layerRef: RefObject<HTMLDivElement | null>
	count: number
}

// An observer fires too late for bulk deletions. WebKit redistributes the remaining
// shapes after each removal, so suspend the slots just for React's DOM mutations.
export class SafariSlotBatch extends Component<SafariSlotBatchProps> {
	override getSnapshotBeforeUpdate(prev: SafariSlotBatchProps) {
		const root = this.props.layerRef.current?.shadowRoot
		// On a 2,000-shape board, rebuilding the slots paid off at about 20 removals.
		if (!root || prev.count - this.props.count < 20) return null
		const slots = Array.from(root.children)
		root.replaceChildren()
		return () => root.append(...slots)
	}

	override componentDidUpdate(
		_prev: SafariSlotBatchProps,
		_state: unknown,
		restore?: (() => void) | null
	) {
		restore?.()
	}

	override render() {
		return null
	}
}

// WebKit can promote every shape overlapping a composited iframe to its own layer.
// Slots let runs of shapes share a layer without reparenting them, which would
// reload embedded content and lose focus when the paint order changes.
export function setupSafariIframeLayers(host: HTMLDivElement) {
	const doc = host.ownerDocument
	const groups: HTMLDivElement[] = []
	const indices = new Map<HTMLElement, number>()
	const frames = new Set<HTMLElement>()

	function assignSlots(changes: [HTMLElement, string][], count: number) {
		// With live slots, WebKit tears down renderers for every attribute change.
		// Detach only the shadow tree during bulk edits to avoid quadratic work.
		const root = host.shadowRoot!
		const defaultSlot = root.firstElementChild!
		const batch = changes.length > 1
		if (batch) root.replaceChildren()
		for (const [shape, slot] of changes) {
			if (slot) shape.slot = slot
			else shape.removeAttribute('slot')
		}
		while (groups.length > count) groups.pop()!.remove()
		if (batch) root.append(defaultSlot, ...groups)
	}

	function clearGroups() {
		if (groups.length) {
			const changes: [HTMLElement, string][] = []
			for (const shape of indices.keys()) {
				if (shape.slot) changes.push([shape, ''])
			}
			assignSlots(changes, 0)
		}
		indices.clear()
	}

	function updateCompositing() {
		// Culling doesn't change paint order. Moving shapes between slots here would
		// stall panning every time an iframe crossed the viewport edge.
		let lowestVisible = Infinity
		for (const frame of frames) {
			if (frame.style.display !== 'none') {
				lowestVisible = Math.min(lowestVisible, indices.get(frame)!)
			}
		}
		for (const group of groups) {
			const transform = Number(group.style.zIndex) > lowestVisible ? 'translateZ(0)' : 'none'
			if (group.style.transform !== transform) group.style.transform = transform
		}
	}

	function update() {
		frames.clear()
		for (const iframe of host.querySelectorAll('iframe')) {
			const shape = iframe.closest<HTMLElement>('.tl-shape')
			if (shape?.parentElement === host) frames.add(shape)
		}

		// Avoid observing transforms and other style changes on canvases without iframes.
		observer.observe(host, {
			childList: true,
			subtree: true,
			...(frames.size && { attributeFilter: ['style'] }),
		})
		if (!frames.size) return clearGroups()

		if (!host.shadowRoot) {
			host.attachShadow({ mode: 'open' }).appendChild(doc.createElement('slot'))
		}

		// Backgrounds can paint below an iframe even when their foreground paints above it.
		indices.clear()
		const shapes = Array.from(host.querySelectorAll<HTMLElement>(':scope > .tl-shape'), (shape) => {
			const index = Number(shape.style.zIndex)
			indices.set(shape, index)
			return { shape, index }
		})
		shapes.sort((a, b) => a.index - b.index)
		const changes: [HTMLElement, string][] = []
		let count = 0
		let aboveIframe = false
		let slot = ''
		for (const { shape } of shapes) {
			if (frames.has(shape)) {
				aboveIframe = true
				slot = ''
			} else if (aboveIframe && !slot) {
				slot = 'above-iframe-' + count
				let group = groups[count]
				if (!group) {
					group = doc.createElement('div')
					group.style.cssText = 'position:absolute;inset:0;pointer-events:none'
					group.appendChild(doc.createElement('slot')).name = slot
					host.shadowRoot!.appendChild(group)
					groups.push(group)
				}
				group.style.zIndex = shape.style.zIndex
				count++
			}
			if (shape.slot !== slot) changes.push([shape, slot])
		}
		assignSlots(changes, count)
		updateCompositing()
	}

	function changesOrder(record: MutationRecord) {
		if (record.type === 'attributes') {
			const shape = record.target as HTMLElement
			const index = indices.get(shape)
			return index !== undefined && index !== Number(shape.style.zIndex)
		}

		if (frames.size && record.target === host) return true
		for (const node of [...record.addedNodes, ...record.removedNodes]) {
			if (node.nodeType !== 1) continue
			const element = node as Element
			if (element.matches('iframe') || element.querySelector('iframe')) return true
		}
		return false
	}

	const observer = new MutationObserver((records) => {
		if (records.some(changesOrder)) update()
		else if (records.some((record) => frames.has(record.target as HTMLElement))) updateCompositing()
	})
	update()
	return () => {
		observer.disconnect()
		clearGroups()
	}
}
