/**
 * Get an incremented name (e.g. New page (2)) from a name (e.g. New page), based on an array of
 * existing names.
 *
 * @param name - The name to increment.
 * @param others - The array of existing names.
 * @public
 */
export function getIncrementedName(name: string, others: string[]) {
	let result = name
	const set = new Set(others)

	while (set.has(result)) {
		const digits = /\d+$/.exec(result)?.[0]
		// Past 15 digits, Number can't add 1 reliably (and the loop would spin forever), and a number
		// that long is an id rather than a counter anyway.
		result =
			digits && digits.length <= 15
				? result.slice(0, -digits.length) + (+digits + 1)
				: `${result} 1`
	}

	return result
}
