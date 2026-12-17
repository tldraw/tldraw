export type Device = 'desktop' | 'tablet' | 'mobile'

export const DEVICES: Record<Device, { label: string; w: number; h: number }> = {
	desktop: { label: 'Desktop', w: 1440, h: 900 },
	tablet: { label: 'Tablet', w: 834, h: 1194 },
	mobile: { label: 'Mobile', w: 390, h: 844 },
}

/** Whether a screen is still at its device's preset size, rather than resized by hand. */
export function isPresetSize(device: Device, w: number, h: number) {
	const preset = DEVICES[device]
	return Math.round(w) === preset.w && Math.round(h) === preset.h
}

/** The device's name at its preset size, otherwise the screen's size in pixels. */
export function screenSizeLabel(device: Device, w: number, h: number) {
	if (isPresetSize(device, w, h)) return DEVICES[device].label
	return `${Math.round(w)} × ${Math.round(h)}`
}
