// WebKit can promote every shape overlapping a composited iframe to its own layer.
// Slots let runs of shapes share a layer without reparenting them, which would
// reload embedded content and lose focus when the paint order changes.
export function setupSafariIframeLayers(host: HTMLDivElement) {
	const doc = host.ownerDocument
	const groups: HTMLDivElement[] = []
	const indices = new Map<HTMLElement, number>()
	const frames = new Map<HTMLElement, string>()

	function clearGroups() {
		for (const shape of indices.keys()) {
			if (shape.slot) shape.removeAttribute('slot')
		}
		indices.clear()
		while (groups.length) groups.pop()!.remove()
	}

	function update() {
		frames.clear()
		for (const iframe of host.querySelectorAll('iframe')) {
			const shape = iframe.closest<HTMLElement>('.tl-shape')
			if (shape?.parentElement === host) frames.set(shape, shape.style.display)
		}

		// Avoid observing transforms and other style changes on canvases without iframes.
		observer.observe(host, {
			childList: true,
			subtree: true,
			...(frames.size && { attributeFilter: ['style'] }),
		})

		const visible = new Set<HTMLElement>()
		for (const [shape, display] of frames) {
			if (display !== 'none') visible.add(shape)
		}
		if (!visible.size) return clearGroups()

		if (!host.shadowRoot) {
			host.attachShadow({ mode: 'open' }).appendChild(doc.createElement('slot'))
		}

		// Backgrounds can paint below an iframe even when their foreground paints above it.
		const shapes = Array.from(host.querySelectorAll<HTMLElement>(':scope > .tl-shape'))
		indices.clear()
		for (const shape of shapes) indices.set(shape, Number(shape.style.zIndex))
		shapes.sort((a, b) => indices.get(a)! - indices.get(b)!)
		let count = 0
		let aboveIframe = false
		let slot = ''
		for (const shape of shapes) {
			if (visible.has(shape)) {
				aboveIframe = true
				slot = ''
			} else if (aboveIframe && !slot) {
				slot = 'above-iframe-' + count
				let group = groups[count]
				if (!group) {
					group = doc.createElement('div')
					group.style.cssText =
						'position:absolute;inset:0;transform:translateZ(0);pointer-events:none'
					group.appendChild(doc.createElement('slot')).name = slot
					host.shadowRoot!.appendChild(group)
					groups.push(group)
				}
				group.style.zIndex = shape.style.zIndex
				count++
			}
			if (shape.slot === slot) continue
			if (slot) shape.slot = slot
			else shape.removeAttribute('slot')
		}
		while (groups.length > count) groups.pop()!.remove()
	}

	function affectsLayers(record: MutationRecord) {
		if (record.type === 'attributes') {
			const shape = record.target as HTMLElement
			if (shape.parentElement !== host || !shape.classList.contains('tl-shape')) return false
			return (
				(frames.has(shape) && frames.get(shape) !== shape.style.display) ||
				(indices.has(shape) && indices.get(shape) !== Number(shape.style.zIndex))
			)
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
		if (records.some(affectsLayers)) update()
	})
	update()
	return () => {
		observer.disconnect()
		clearGroups()
	}
}
