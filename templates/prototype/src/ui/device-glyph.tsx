import { DEVICES, Device } from '../devices'

/** A small outline in the device's proportions, so screens read by shape at a glance. */
export function DeviceGlyph({ device }: { device: Device }) {
	const { w, h } = DEVICES[device]
	const scale = 14 / Math.max(w, h)
	return (
		<span className="device-glyph" aria-hidden>
			<span style={{ width: Math.round(w * scale), height: Math.round(h * scale) }} />
		</span>
	)
}
