/** What the guides overlay draws over a frame, in pixels at export size. */
export interface FormatGuides {
	/** The inset that copy and the logo keep to. */
	margin: number
	/** Bands that the platform's own interface covers, measured in from each edge. */
	covered?: { top?: number; bottom?: number }
	/** The aspect ratio (width / height) of the centred crop the platform shows as a thumbnail. */
	thumbnail?: number
	/** Print bleed outside the trim, and the inset inside it that a guillotine won't reach. */
	print?: { bleed: number; safe: number }
}

export interface Format {
	id: string
	label: string
	channel: string
	w: number
	h: number
	/** Type sizes in pixels at export size, set for how far away the format is read. Layouts scale them. */
	type: { display: number; text: number }
	guides: FormatGuides
}

/** Sizes are in pixels at export size. */
export const FORMATS: Format[] = [
	{
		id: 'social-square',
		label: 'Instagram post',
		channel: 'Social',
		w: 1080,
		h: 1080,
		type: { display: 108, text: 36 },
		guides: { margin: 72, thumbnail: 3 / 4 },
	},
	{
		id: 'social-story',
		label: 'Story',
		channel: 'Social',
		w: 1080,
		h: 1920,
		type: { display: 164, text: 44 },
		// Meta asks for roughly the top and bottom 14% to stay clear of text.
		guides: { margin: 80, covered: { top: 250, bottom: 250 } },
	},
	{
		id: 'web-banner',
		label: 'Web banner',
		channel: 'Display',
		w: 1200,
		h: 628,
		type: { display: 104, text: 29 },
		guides: { margin: 48 },
	},
	{
		id: 'poster-a4',
		label: 'A4 poster',
		channel: 'Print',
		w: 1240,
		h: 1754,
		type: { display: 150, text: 40 },
		// 1240px across A4's 210mm is 5.9px/mm: 3mm bleed, 5mm safe.
		guides: { margin: 80, print: { bleed: 18, safe: 30 } },
	},
]

export function getFormat(id: string | undefined) {
	return FORMATS.find((format) => format.id === id)
}
