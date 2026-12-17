export type Device = 'desktop' | 'tablet' | 'mobile'

export const DEVICES: Record<Device, { label: string; w: number; h: number }> = {
	desktop: { label: 'Desktop', w: 1440, h: 900 },
	tablet: { label: 'Tablet', w: 834, h: 1194 },
	mobile: { label: 'Mobile', w: 390, h: 844 },
}
