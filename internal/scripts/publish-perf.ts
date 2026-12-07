import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { GetObjectCommand, NoSuchKey, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { validateReport } from '../../apps/examples/bench/micro/report'
import { parseHistory, type BenchmarkRun, type History } from '../shared/perf'
import { append, normalize, normalizeMicro } from './lib/perf-history'

const prefix = 'perf/v1/'
const empty: History<BenchmarkRun> = { version: 1, runs: [] }
async function main() {
	const [file, mode, ...extra] = process.argv.slice(2)
	if (!file || extra.length || (mode && mode !== '--publish'))
		throw Error('Usage: pnpm bench:feed <report.json> [--publish]')
	const report = JSON.parse(await readFile(file, 'utf8'))
	const date = path.basename(path.dirname(file)).replace(/T(\d\d)-(\d\d)-(\d\d)\./, 'T$1:$2:$3.')
	const indexFile = report.kind === 'micro' ? 'sdk.json' : 'history.json'
	const { run, details } =
		indexFile === 'sdk.json' ? normalizeMicro(validateReport(report)) : normalize(report, date)
	const detailKey = 'runs/' + run.id + '.json'
	if (!mode) {
		const dir = path.resolve('.bench/public')
		await mkdir(path.join(dir, 'runs'), { recursive: true })
		const index = path.join(dir, indexFile)
		const previous = await readFile(index, 'utf8').catch((e) => {
			if (e.code === 'ENOENT') return JSON.stringify(empty)
			throw e
		})
		await writeFile(path.join(dir, detailKey), JSON.stringify(details))
		await writeFile(
			index + '.tmp',
			JSON.stringify(append(parseHistory(JSON.parse(previous), indexFile), run))
		)
		await rename(index + '.tmp', index)
		process.stdout.write('Local feed: ' + index + '\n')
		return
	}
	if (indexFile === 'sdk.json' ? report.dirty !== false : report.dirty !== '')
		throw Error('Only publish clean reference builds')
	const { PERF_R2_ACCESS_KEY_ID: accessKeyId, PERF_R2_SECRET_ACCESS_KEY: secretAccessKey } =
		process.env
	if (!accessKeyId || !secretAccessKey) throw Error('Missing benchmark R2 credentials')
	const client = new S3Client({
		region: 'auto',
		endpoint: 'https://c34edc4e76350954b63adebde86d5eb1.r2.cloudflarestorage.com',
		credentials: { accessKeyId, secretAccessKey },
	})
	const index = { Bucket: 'cdn', Key: prefix + indexFile }
	const existing = await client.send(new GetObjectCommand(index)).catch((e) => {
		if (e instanceof NoSuchKey) return undefined
		throw e
	})
	const history = existing
		? parseHistory(JSON.parse(await existing.Body!.transformToString()), indexFile)
		: empty
	await client.send(
		new PutObjectCommand({
			Bucket: index.Bucket,
			Key: prefix + detailKey,
			Body: JSON.stringify(details),
			ContentType: 'application/json',
			CacheControl: 'public, max-age=31536000, immutable',
		})
	)
	// A concurrent publisher must retry against the new index instead of losing a run.
	await client.send(
		new PutObjectCommand({
			...index,
			Body: JSON.stringify(append(history, run)),
			ContentType: 'application/json',
			CacheControl: 'public, max-age=3600',
			...(existing ? { IfMatch: existing.ETag } : { IfNoneMatch: '*' }),
		})
	)
	process.stdout.write('Published ' + run.id + '\n')
}
main().catch((e) => {
	console.error(e)
	process.exitCode = 1
})
