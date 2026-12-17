import { BrandKit } from '../brand/brand-kits'

export interface GenerateRequest {
	prompt: string
	brand: BrandKit
	count: number
	/** Source image for variations: a URL or data URL. */
	reference?: string
}

export interface GeneratedImage {
	src: string
	w: number
	h: number
	model: string
	seed: number
}

/**
 * Where images come from. The kit ships `placeholderProvider`, which draws images locally so the
 * board works with no keys. `httpProvider` posts to your own endpoint, which calls whichever model
 * you use and returns `{ images: GeneratedImage[] }`.
 */
export interface ImageProvider {
	id: string
	label: string
	generate(request: GenerateRequest): Promise<GeneratedImage[]>
}

export function httpProvider(endpoint: string, label = 'Your model'): ImageProvider {
	return {
		id: `http:${endpoint}`,
		label,
		async generate(request) {
			const response = await fetch(endpoint, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					prompt: `${request.prompt}\n\nBrand guidance: ${request.brand.promptGuidance}`,
					count: request.count,
					reference: request.reference,
				}),
			})
			if (!response.ok) throw new Error(`Generation failed: HTTP ${response.status}`)
			const { images } = (await response.json()) as { images: GeneratedImage[] }
			return images
		},
	}
}

function escapeXml(text: string) {
	return text.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`)
}

function wrap(text: string, width: number) {
	const lines: string[] = []
	let line = ''
	for (const word of text.split(/\s+/)) {
		if ((line + ' ' + word).trim().length > width) {
			lines.push(line)
			line = word
		} else {
			line = (line + ' ' + word).trim()
		}
	}
	if (line) lines.push(line)
	return lines.slice(0, 4)
}

function placeholderImage(prompt: string, brand: BrandKit, seed: number): GeneratedImage {
	const w = 1024
	const h = 1024
	const { primary, accent, secondary, paper, ink } = brand.colors
	const angle = seed % 360
	const r = 180 + (seed % 140)
	const cx = 300 + ((seed * 7) % 420)
	const cy = 300 + ((seed * 13) % 360)
	const lines = wrap(prompt, 28)
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs><linearGradient id="g" gradientTransform="rotate(${angle} .5 .5)"><stop offset="0" stop-color="${paper}"/><stop offset="1" stop-color="${primary}"/></linearGradient></defs>
<rect width="${w}" height="${h}" fill="url(#g)"/>
<circle cx="${cx}" cy="${cy}" r="${r}" fill="${accent}" opacity=".85"/>
<rect x="${((seed * 3) % 500) + 200}" y="${((seed * 5) % 400) + 380}" width="260" height="260" rx="24" fill="${secondary}" opacity=".75"/>
${lines.map((l, i) => `<text x="64" y="${h - 200 + i * 44}" font-family="${escapeXml(brand.fonts.heading.fontFamily)}" font-size="36" fill="${ink}">${escapeXml(l)}</text>`).join('')}
<text x="64" y="${h - 48}" font-family="monospace" font-size="22" fill="${ink}" opacity=".6">placeholder · seed ${seed}</text>
</svg>`
	return {
		src: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
		w,
		h,
		model: 'placeholder',
		seed,
	}
}

export const placeholderProvider: ImageProvider = {
	id: 'placeholder',
	label: 'Placeholder (no API key)',
	async generate({ prompt, brand, count }) {
		await new Promise((resolve) => setTimeout(resolve, 400))
		return Array.from({ length: count }, () =>
			placeholderImage(prompt, brand, Math.floor(Math.random() * 100_000))
		)
	},
}

const endpoint = import.meta.env.VITE_IMAGE_ENDPOINT as string | undefined

export const imageProvider: ImageProvider = endpoint ? httpProvider(endpoint) : placeholderProvider
