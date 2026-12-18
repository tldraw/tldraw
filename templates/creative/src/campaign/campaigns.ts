export const LOCALES = {
	'en-GB': { label: 'English', short: 'EN' },
	'de-DE': { label: 'Deutsch', short: 'DE' },
	'fr-FR': { label: 'Français', short: 'FR' },
	'es-ES': { label: 'Español', short: 'ES' },
	'ja-JP': { label: '日本語', short: 'JA' },
} as const

export type Locale = keyof typeof LOCALES

export const DEFAULT_LOCALE: Locale = 'en-GB'

export type MessageKey = 'headline' | 'body' | 'cta'

/** A property's details, for campaigns that advertise one listing. */
export type ListingKey = 'price' | 'address' | 'facts'

export type CopyKey = MessageKey | ListingKey

export type Copy = Record<MessageKey, string> & Partial<Record<ListingKey, string>>

export interface Campaign {
	id: string
	brandId: string
	name: string
	copy: Record<Locale, Copy>
}

/**
 * Each brand's current campaign and its copy deck. Collateral reads its text from here by copy key,
 * so a locale variant swaps the words and keeps the layout.
 */
export const CAMPAIGNS: Campaign[] = [
	{
		id: 'harbour-spring',
		brandId: 'harbour',
		name: 'Spring move',
		copy: {
			'en-GB': {
				headline: 'Find the home that fits the next chapter',
				body: 'Free valuations this spring, from agents who know your street.',
				cta: 'Book a valuation',
			},
			'de-DE': {
				headline: 'Finden Sie das Zuhause für Ihr nächstes Kapitel',
				body: 'Kostenlose Immobilienbewertung diesen Frühling – von Maklern, die Ihre Nachbarschaft kennen.',
				cta: 'Bewertung vereinbaren',
			},
			'fr-FR': {
				headline: 'Trouvez la maison de votre prochain chapitre',
				body: 'Estimations gratuites ce printemps, par des agents qui connaissent votre rue.',
				cta: 'Demander une estimation',
			},
			'es-ES': {
				headline: 'Encuentra el hogar para tu próximo capítulo',
				body: 'Tasaciones gratuitas esta primavera, con agentes que conocen tu barrio.',
				cta: 'Pedir una tasación',
			},
			'ja-JP': {
				headline: '次の章にふさわしい住まいを',
				body: 'この春、地域を知り尽くした担当者が無料で査定します。',
				cta: '査定を予約する',
			},
		},
	},
	{
		id: 'harbour-row',
		brandId: 'harbour',
		name: '14 Harbour Row',
		copy: {
			'en-GB': {
				headline: 'A harbour-side house with room to grow',
				body: 'Four bedrooms, a walled garden and the water at the end of the road.',
				cta: 'Book a viewing',
				price: '£1,250,000',
				address: '14 Harbour Row, Old Town',
				facts: '4 bedrooms · 2 bathrooms · 1,850 sq ft',
			},
			'de-DE': {
				headline: 'Ein Haus am Hafen mit Raum zum Wachsen',
				body: 'Vier Schlafzimmer, ein ummauerter Garten und das Wasser am Ende der Straße.',
				cta: 'Besichtigung buchen',
				price: '1.250.000 £',
				address: '14 Harbour Row, Old Town',
				facts: '4 Schlafzimmer · 2 Bäder · 172 m²',
			},
			'fr-FR': {
				headline: 'Une maison sur le port, avec de la place pour grandir',
				body: 'Quatre chambres, un jardin clos et la mer au bout de la rue.',
				cta: 'Réserver une visite',
				price: '1 250 000 £',
				address: '14 Harbour Row, Old Town',
				facts: '4 chambres · 2 salles de bain · 172 m²',
			},
			'es-ES': {
				headline: 'Una casa junto al puerto con espacio para crecer',
				body: 'Cuatro dormitorios, un jardín amurallado y el mar al final de la calle.',
				cta: 'Reservar una visita',
				price: '1.250.000 £',
				address: '14 Harbour Row, Old Town',
				facts: '4 dormitorios · 2 baños · 172 m²',
			},
			'ja-JP': {
				headline: '港のそばの、ゆとりある家',
				body: '寝室4室、塀に囲まれた庭、通りの先には海。',
				cta: '内覧を予約する',
				price: '£1,250,000',
				address: '14 Harbour Row, Old Town',
				facts: '寝室4 · 浴室2 · 172 m²',
			},
		},
	},
	{
		id: 'northwind-supper',
		brandId: 'northwind',
		name: 'Sunday supper',
		copy: {
			'en-GB': {
				headline: 'Sunday supper, sorted',
				body: 'Seasonal boxes with everything for a table of six. Delivered Saturday.',
				cta: 'Order your box',
			},
			'de-DE': {
				headline: 'Das Sonntagsessen ist gesichert',
				body: 'Saisonale Kochboxen mit allem für sechs Personen. Lieferung am Samstag.',
				cta: 'Box bestellen',
			},
			'fr-FR': {
				headline: 'Le dîner du dimanche, c’est réglé',
				body: 'Des paniers de saison pour une table de six. Livrés le samedi.',
				cta: 'Commander mon panier',
			},
			'es-ES': {
				headline: 'La cena del domingo, resuelta',
				body: 'Cajas de temporada con todo para seis. Entrega el sábado.',
				cta: 'Pedir mi caja',
			},
			'ja-JP': {
				headline: '日曜の夕食は、おまかせ',
				body: '6人分の旬の食材をひと箱に。土曜日にお届けします。',
				cta: '注文する',
			},
		},
	},
	{
		id: 'lumen-save',
		brandId: 'lumen',
		name: 'Save as you go',
		copy: {
			'en-GB': {
				headline: 'Round up every purchase. Watch it grow.',
				body: 'Spare change goes straight into savings earning 4.1% AER.',
				cta: 'Start saving',
			},
			'de-DE': {
				headline: 'Jeden Einkauf aufrunden. Zusehen, wie es wächst.',
				body: 'Das Wechselgeld fließt direkt auf Ihr Sparkonto mit 4,1 % Zinsen p. a.',
				cta: 'Jetzt sparen',
			},
			'fr-FR': {
				headline: 'Arrondissez chaque achat. Regardez votre épargne grandir.',
				body: 'Vos centimes rejoignent une épargne rémunérée à 4,1 % par an.',
				cta: 'Commencer à épargner',
			},
			'es-ES': {
				headline: 'Redondea cada compra. Mira cómo crece.',
				body: 'El cambio va directo a un ahorro al 4,1 % TAE.',
				cta: 'Empezar a ahorrar',
			},
			'ja-JP': {
				headline: 'お買い物のおつりで、自然に貯まる',
				body: 'おつりは年利4.1%の貯蓄口座へ自動で積み立てられます。',
				cta: '貯蓄をはじめる',
			},
		},
	},
	{
		id: 'atelier-linen',
		brandId: 'atelier',
		name: 'Linen season',
		copy: {
			'en-GB': {
				headline: 'Linen season',
				body: 'Washed European linen, cut in our Porto studio. New pieces each Thursday.',
				cta: 'Shop the edit',
			},
			'de-DE': {
				headline: 'Leinensaison',
				body: 'Gewaschenes europäisches Leinen, zugeschnitten in unserem Atelier in Porto. Neue Stücke jeden Donnerstag.',
				cta: 'Zur Auswahl',
			},
			'fr-FR': {
				headline: 'La saison du lin',
				body: 'Lin européen lavé, coupé dans notre atelier de Porto. Nouveautés chaque jeudi.',
				cta: 'Découvrir la sélection',
			},
			'es-ES': {
				headline: 'Temporada de lino',
				body: 'Lino europeo lavado, cortado en nuestro taller de Oporto. Novedades cada jueves.',
				cta: 'Ver la selección',
			},
			'ja-JP': {
				headline: 'リネンの季節',
				body: 'ポルトのアトリエで裁断した、洗いざらしのヨーロッパリネン。毎週木曜に新作を。',
				cta: 'コレクションを見る',
			},
		},
	},
]

export function hasListing(campaign: Campaign) {
	return Boolean(campaign.copy[DEFAULT_LOCALE].price)
}

export function getCampaign(id: string | undefined) {
	return CAMPAIGNS.find((campaign) => campaign.id === id)
}

export function getBrandCampaigns(brandId: string) {
	return CAMPAIGNS.filter((campaign) => campaign.brandId === brandId)
}

export function getBrandCampaign(brandId: string) {
	return CAMPAIGNS.find((campaign) => campaign.brandId === brandId) ?? CAMPAIGNS[0]
}
