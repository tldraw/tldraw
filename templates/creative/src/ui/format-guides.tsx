import { TLUiOverrides, atom, useEditor, useValue } from 'tldraw'
import { isCollateral } from '../collateral/collateral'
import { FormatGuides as Guides, getFormat } from '../collateral/formats'
import { isClientView } from '../people'

export const guidesVisible = atom('guides visible', false)

export function toggleGuides() {
	guidesVisible.set(!guidesVisible.get())
}

export const guidesOverrides: TLUiOverrides = {
	actions(_editor, actions) {
		actions['toggle-guides'] = {
			id: 'toggle-guides',
			label: 'Guides',
			kbd: 'shift+g',
			readonlyOk: true,
			onSelect: toggleGuides,
		}
		return actions
	},
}

/**
 * Each piece of collateral's margins, platform safe zones and print bleed, drawn in front of the
 * canvas so they are never part of an export.
 */
export function FormatGuides() {
	const editor = useEditor()
	const frames = useValue(
		'format guides',
		() => {
			if (!guidesVisible.get() || isClientView()) return []
			const zoom = editor.getZoomLevel()
			return editor
				.getRenderingShapes()
				.filter(({ id }) => !editor.isShapeHidden(id))
				.map(({ shape }) => shape)
				.filter(isCollateral)
				.flatMap((frame) => {
					const format = getFormat(frame.meta.formatId as string | undefined)
					const bounds = editor.getShapePageBounds(frame)
					if (!format || !bounds) return []
					const { x, y } = editor.pageToViewport(bounds.point)
					return [
						{
							id: frame.id,
							x,
							y,
							w: bounds.w * zoom,
							h: bounds.h * zoom,
							format: { w: format.w, h: format.h },
							guides: format.guides,
						},
					]
				})
		},
		[editor]
	)

	return (
		<>
			{frames.map((frame) => (
				<svg
					key={frame.id}
					className="format-guides"
					width={frame.w}
					height={frame.h}
					viewBox={`0 0 ${frame.format.w} ${frame.format.h}`}
					preserveAspectRatio="none"
					style={{ transform: `translate(${frame.x}px, ${frame.y}px)` }}
					aria-hidden
				>
					<GuideMarks w={frame.format.w} h={frame.format.h} guides={frame.guides} />
				</svg>
			))}
		</>
	)
}

function GuideMarks({ w, h, guides }: { w: number; h: number; guides: Guides }) {
	const { margin, covered, thumbnail, print } = guides
	const cropW = thumbnail ? Math.min(w, h * thumbnail) : w
	const cropH = thumbnail ? Math.min(h, w / thumbnail) : h
	const coveredTop = covered?.top ?? 0
	const coveredBottom = covered?.bottom ?? 0
	const top = Math.max(margin, coveredTop)
	const bottom = Math.max(margin, coveredBottom)
	return (
		<>
			{coveredTop > 0 && <rect className="format-guides__covered" width={w} height={coveredTop} />}
			{coveredBottom > 0 && (
				<rect
					className="format-guides__covered"
					y={h - coveredBottom}
					width={w}
					height={coveredBottom}
				/>
			)}
			{cropW < w && (
				<>
					<rect className="format-guides__covered" width={(w - cropW) / 2} height={h} />
					<rect
						className="format-guides__covered"
						x={(w + cropW) / 2}
						width={(w - cropW) / 2}
						height={h}
					/>
				</>
			)}
			{cropH < h && (
				<>
					<rect className="format-guides__covered" width={w} height={(h - cropH) / 2} />
					<rect
						className="format-guides__covered"
						y={(h + cropH) / 2}
						width={w}
						height={(h - cropH) / 2}
					/>
				</>
			)}
			<rect
				className="format-guides__margin"
				x={margin}
				y={top}
				width={w - margin * 2}
				height={h - top - bottom}
			/>
			<line className="format-guides__centre" x1={w / 2} y1={0} x2={w / 2} y2={h} />
			{print && (
				<>
					<rect
						className="format-guides__print"
						x={-print.bleed}
						y={-print.bleed}
						width={w + print.bleed * 2}
						height={h + print.bleed * 2}
					/>
					<rect
						className="format-guides__print"
						x={print.safe}
						y={print.safe}
						width={w - print.safe * 2}
						height={h - print.safe * 2}
					/>
				</>
			)}
		</>
	)
}
