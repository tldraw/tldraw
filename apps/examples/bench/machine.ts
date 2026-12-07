import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// A per-user random ID survives checkout changes without publishing a hostname or serial number.
export function machineId() {
	const dir = path.join(os.homedir(), '.config', 'tldraw')
	const file = path.join(dir, 'benchmark-machine-id')
	mkdirSync(dir, { recursive: true })
	try {
		writeFileSync(file, randomBytes(8).toString('hex'), { flag: 'wx' })
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
	}
	const id = readFileSync(file, 'utf8').trim()
	if (!/^[a-f0-9]{16}$/.test(id)) throw Error('Invalid benchmark machine ID in ' + file)
	return id
}
