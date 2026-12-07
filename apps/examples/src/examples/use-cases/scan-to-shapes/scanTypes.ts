/** `[left, top, right, bottom]` in pixels of the image given to the recognizer. */
export type ScanBox = [left: number, top: number, right: number, bottom: number]

/** `[x, y]` in pixels of the image given to the recognizer. */
export type ScanPoint = [x: number, y: number]

export const SCAN_GEO_KINDS = [
	'rectangle',
	'ellipse',
	'diamond',
	'triangle',
	'hexagon',
	'cloud',
	'star',
] as const
export type ScanGeoKind = (typeof SCAN_GEO_KINDS)[number]

export const SCAN_COLORS = [
	'black',
	'grey',
	'red',
	'orange',
	'yellow',
	'green',
	'blue',
	'violet',
	'light-red',
	'light-green',
	'light-blue',
	'light-violet',
] as const
export type ScanColor = (typeof SCAN_COLORS)[number]

export const SCAN_DASHES = ['solid', 'dashed', 'dotted'] as const
export type ScanDash = (typeof SCAN_DASHES)[number]

export interface ScanShapeElement {
	kind: 'shape'
	id: string
	geo: ScanGeoKind
	box: ScanBox
	text: string
	color: ScanColor
	filled: boolean
	dash: ScanDash
}

export interface ScanNoteElement {
	kind: 'note'
	id: string
	box: ScanBox
	text: string
	color: ScanColor
}

export interface ScanTextElement {
	kind: 'text'
	id: string
	box: ScanBox
	text: string
	color: ScanColor
}

export interface ScanConnectorElement {
	kind: 'connector'
	id: string
	start: ScanPoint
	end: ScanPoint
	/** A point on the stroke about halfway along, which captures how far it curves. */
	via: ScanPoint | null
	from: string | null
	to: string | null
	arrowheadStart: boolean
	arrowheadEnd: boolean
	text: string
	textBox: ScanBox | null
	color: ScanColor
	dash: ScanDash
}

export type ScanElement =
	| ScanShapeElement
	| ScanNoteElement
	| ScanTextElement
	| ScanConnectorElement

export interface ScanRecognizerInput {
	image: Blob
	width: number
	height: number
}

export interface ScanRecognition {
	elements: ScanElement[]
	/**
	 * The part of the photo that is the writing surface, inside any frame. Ink outside it is
	 * ignored. Null when the surface fills the photo.
	 */
	surface: ScanBox | null
}

/**
 * Says what is in a photo. A recognizer only has to be roughly right about where things are: the
 * importer snaps every element to the ink it finds, and keeps any ink the recognizer did not
 * account for as freehand strokes.
 */
export type ScanRecognizer = (input: ScanRecognizerInput) => Promise<ScanRecognition>
