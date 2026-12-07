// Fast SVG path data building.
//
// Browsers don't render differences below a hundredth of a pixel, so we emit at most 2 decimal
// places. Stringifying doubles rounded to 2 decimals is slow (they routinely miss V8's fast
// float-to-string path), and concatenating many small strings costs more than the math itself.
// Instead we round every coordinate to an integer number of hundredths ("centi-pixels") and
// write decimal digits straight into a byte buffer, decoding to a string once per path.
//
// Paths use relative commands (t/q/a/l) wherever possible: deltas between consecutive points
// are small numbers, which keeps the path data compact. Because deltas are differences of the
// rounded integers, they sum back to the rounded absolute positions exactly: no drift.

let buf = new Uint8Array(65536)
let view = new DataView(buf.buffer)
let pos = 0
const decoder = new TextDecoder()

function ensure(n: number) {
	if (pos + n > buf.length) {
		const next = new Uint8Array(buf.length * 2)
		next.set(buf)
		buf = next
		view = new DataView(buf.buffer)
	}
}

/** Start a new path. Builders must call this before writing. */
export function resetPath() {
	pos = 0
}

/** Append a string of ASCII characters (command letters, arc flags) to the path. */
export function writeStr(s: string) {
	ensure(s.length)
	for (let i = 0; i < s.length; i++) {
		buf[pos++] = s.charCodeAt(i)
	}
}

// Most relative coordinates fit in two fragments of up to three ASCII bytes each.
// The high byte holds the length. Overlapping writes discard it and any unused bytes.
function pack(s: string) {
	let word = s.length << 24
	for (let i = 0; i < s.length; i++) word |= s.charCodeAt(i) << (8 * i)
	return word
}

const integers = new Uint32Array(200)
const fractions = new Uint32Array(100)
for (let i = 0; i < 100; i++) {
	// Separate entries for negative and positive zero keep the sign in `-.5`.
	const digits = i === 0 ? '' : String(i)
	integers[99 - i] = pack('-' + digits)
	integers[100 + i] = pack(digits)
	fractions[i] = pack(i === 0 ? '' : '.' + String(i).padStart(2, '0').replace(/0$/, ''))
}

function writePacked(word: number) {
	view.setUint32(pos, word, true)
	pos += word >>> 24
}

function writeDigits(n: number) {
	if (n >= 10) writeDigits((n / 10) | 0)
	buf[pos++] = 48 + (n % 10)
}

function writeCoordinate(n: number) {
	if (n === 0) {
		buf[pos++] = 48 // '0'
		return
	}
	const whole = (n / 100) | 0
	if (whole > -100 && whole < 100) {
		writePacked(integers[100 + whole - Number(n < 0)])
	} else {
		if (whole < 0) buf[pos++] = 45 // '-'
		writeDigits(Math.abs(whole))
	}
	writePacked(fractions[Math.abs(n - whole * 100)])
}

/**
 * Append a value given in integer hundredths, e.g. 255 as `2.55`, -30 as `-.3`, 0 as `0`.
 * Assumes |n| < 2^31, which holds for canvas coordinates (|v| < ~21 million px).
 */
export function writeC(n: number) {
	ensure(16)
	writeCoordinate(n)
}

/** Append a coordinate pair given in integer hundredths as `x,y `. */
export function writeCPair(nx: number, ny: number) {
	ensure(32)
	writeCoordinate(nx)
	buf[pos++] = 44 // ','
	writeCoordinate(ny)
	buf[pos++] = 32 // ' '
}

/** Finish the path: decode everything written since `resetPath` and reset the writer. */
export function finishPath(): string {
	const s = decoder.decode(buf.subarray(0, pos))
	pos = 0
	return s
}

/** Round a coordinate to integer hundredths. */
export function toCenti(v: number): number {
	return Math.round(v * 100)
}
