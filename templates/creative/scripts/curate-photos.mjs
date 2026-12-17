// Builds src/library/photos.json from Pexels searches, so the kit ships with real photography and
// needs no API key at runtime. Put a Pexels API key (https://www.pexels.com/api/) in .env as
// PEXELS_API_KEY, then run `npm run curate-photos`.
//
// Each brand's queries describe the photography its brand guidelines would approve.
import { writeFile } from 'node:fs/promises'

const QUERIES = {
	northwind: [
		'family dinner table overhead',
		'fresh vegetables market',
		'home cooking kitchen',
		'breakfast table morning light',
		'grocery basket produce',
	],
	lumen: [
		'young professional laptop cafe',
		'couple planning finances home',
		'modern city architecture',
		'small business owner shop',
		'smartphone payment',
	],
	atelier: [
		'fashion editorial portrait',
		'minimal fashion studio',
		'linen fabric texture',
		'model street style',
		'tailoring workshop',
	],
	harbour: [
		'modern house exterior',
		'bright living room interior',
		'kitchen interior natural light',
		'couple holding keys new home',
		'apartment balcony city view',
	],
}
const PER_QUERY = 3

const key = process.env.PEXELS_API_KEY
if (!key) {
	console.error('Set PEXELS_API_KEY in .env (see .env.example)')
	process.exit(1)
}

const photos = []
const seen = new Set()
for (const [brandId, queries] of Object.entries(QUERIES)) {
	for (const query of queries) {
		const url = new URL('https://api.pexels.com/v1/search')
		url.search = new URLSearchParams({ query, per_page: String(PER_QUERY * 2), size: 'large' })
		const response = await fetch(url, { headers: { Authorization: key } })
		if (!response.ok) throw new Error(`${query}: HTTP ${response.status}`)
		const { photos: results } = await response.json()
		for (const photo of results.filter((p) => !seen.has(p.id)).slice(0, PER_QUERY)) {
			seen.add(photo.id)
			photos.push({
				id: `pexels-${photo.id}`,
				brandId,
				query,
				alt: photo.alt || query,
				w: photo.width,
				h: photo.height,
				avgColor: photo.avg_color,
				src: `${photo.src.original}?auto=compress&cs=tinysrgb&w=1600`,
				thumb: photo.src.medium,
				photographer: photo.photographer,
				photographerUrl: photo.photographer_url,
				pexelsUrl: photo.url,
			})
		}
	}
}

await writeFile(
	new URL('../src/library/photos.json', import.meta.url),
	JSON.stringify(photos, null, '\t') + '\n'
)
console.log(`Wrote ${photos.length} photos`)
