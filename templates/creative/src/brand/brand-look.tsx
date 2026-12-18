import { SafeId } from 'tldraw'
import { BrandKit } from './brand-kits'

type BrandRole = keyof BrandKit['colors']

/** A brand's photography treatment, applied to every photo in its collateral. */
export interface BrandLook {
	name: string
	description: string
	/** -1 is cool, 1 is warm. */
	warmth: number
	/** 1 leaves contrast unchanged. */
	contrast: number
	/** 1 leaves saturation unchanged, 0 is black and white. */
	saturation: number
	/** Lifts the shadows towards a brand colour; amount runs from 0 to 1. */
	tint?: { role: BrandRole; amount: number }
}

// A 4×5 colour matrix extended to 5×5, so treatments compose by multiplication.
type Matrix = number[][]

const IDENTITY: Matrix = [
	[1, 0, 0, 0, 0],
	[0, 1, 0, 0, 0],
	[0, 0, 1, 0, 0],
	[0, 0, 0, 1, 0],
	[0, 0, 0, 0, 1],
]

// Rec. 709 luminance weights, matching sRGB.
const LUMA = [0.2126, 0.7152, 0.0722]

function multiply(a: Matrix, b: Matrix): Matrix {
	return a.map((row) => b[0].map((_, j) => row.reduce((sum, value, k) => sum + value * b[k][j], 0)))
}

function rgbRows(rows: (i: number) => number[]): Matrix {
	return [rows(0), rows(1), rows(2), IDENTITY[3], IDENTITY[4]]
}

function saturation(s: number): Matrix {
	return rgbRows((i) => [...LUMA.map((l, j) => l * (1 - s) + (i === j ? s : 0)), 0, 0])
}

function contrast(c: number): Matrix {
	return rgbRows((i) => [...[0, 1, 2].map((j) => (i === j ? c : 0)), 0, 0.5 - 0.5 * c])
}

function warmth(w: number): Matrix {
	const gains = [1 + 0.1 * w, 1 + 0.02 * w, 1 - 0.12 * w]
	return rgbRows((i) => [...[0, 1, 2].map((j) => (i === j ? gains[i] : 0)), 0, 0])
}

/** Blends towards a ramp that runs from the tint colour in the shadows to white in the highlights. */
function tint(hex: string, amount: number): Matrix {
	const color = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
	return rgbRows((i) => [
		...LUMA.map((l, j) => amount * (1 - color[i]) * l + (i === j ? 1 - amount : 0)),
		0,
		amount * color[i],
	])
}

/** The look as `feColorMatrix` values. */
export function lookMatrix(kit: BrandKit) {
	const { look } = kit
	const steps = [
		warmth(look.warmth),
		saturation(look.saturation),
		contrast(look.contrast),
		look.tint ? tint(kit.colors[look.tint.role].hex, look.tint.amount) : IDENTITY,
	]
	// Each step applies to the output of the one before it.
	const matrix = steps.reduce((acc, step) => multiply(step, acc), IDENTITY)
	return matrix
		.slice(0, 4)
		.flat()
		.map((value) => Number(value.toFixed(4)))
		.join(' ')
}

/**
 * One id per brand. The page and an SVG export can both define it, but every copy holds the same
 * filter, so it doesn't matter which one a reference finds.
 */
export function lookFilterId(kit: BrandKit) {
	return `brand-look-${kit.id}` as SafeId
}

export function LookFilter({ kit }: { kit: BrandKit }) {
	return (
		// feColorMatrix works in linear RGB by default; the look is defined in sRGB.
		<filter id={lookFilterId(kit)} colorInterpolationFilters="sRGB">
			<feColorMatrix type="matrix" values={lookMatrix(kit)} />
		</filter>
	)
}

/** Every brand's look as SVG filters, for CSS `filter: url(#…)` to reference. */
export function LookFilters({ kits }: { kits: BrandKit[] }) {
	return (
		<svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
			<defs>
				{kits.map((kit) => (
					<LookFilter key={kit.id} kit={kit} />
				))}
			</defs>
		</svg>
	)
}
