import { describe, expect, it } from 'vitest'
import { OgRenderDebouncer } from './ogRenderDebounce'

const DEBOUNCE = 30_000
const MAX_WAIT = 300_000
const PERSIST = 8_000

function makeDebouncer() {
	return new OgRenderDebouncer({ debounceMs: DEBOUNCE, maxWaitMs: MAX_WAIT })
}

function simulate({
	persistEveryMs,
	forMs,
	evictBeforeAlarm = false,
}: {
	persistEveryMs: number
	forMs: number
	evictBeforeAlarm?: boolean
}) {
	let debouncer = makeDebouncer()
	const renderTimes: number[] = []
	let reArms = 0
	let alarmFires = 0
	let alarmAt: number | null = null
	let persists = 0

	const serviceAlarmsUntil = (now: number) => {
		while (alarmAt !== null && alarmAt <= now) {
			const firedAt = alarmAt
			alarmAt = null
			alarmFires++
			const result = debouncer.onAlarm(firedAt)
			if (result.render) {
				renderTimes.push(firedAt)
			} else {
				alarmAt = result.reArmAt
				reArms++
			}
		}
	}

	for (let t = 0; t <= forMs; t += persistEveryMs) {
		serviceAlarmsUntil(t)
		persists++
		// The object arms the alarm on every persist, so the durable copy never lags the deadline.
		alarmAt = debouncer.onPersist(t)
	}
	if (evictBeforeAlarm) debouncer = makeDebouncer()
	serviceAlarmsUntil(forMs + MAX_WAIT + DEBOUNCE)

	return { renderTimes, renders: renderTimes.length, reArms, alarmFires, persists }
}

describe('OgRenderDebouncer', () => {
	it('does not render while edits keep arriving', () => {
		const debouncer = makeDebouncer()

		debouncer.onPersist(0)
		// An alarm set for t=30s fires, but another persist has moved the deadline to t=38s.
		debouncer.onPersist(8_000)

		expect(debouncer.onAlarm(30_000)).toEqual({ render: false, reArmAt: 38_000 })
	})

	it('renders once editing settles for the debounce window', () => {
		const debouncer = makeDebouncer()

		debouncer.onPersist(0)

		expect(debouncer.onAlarm(30_000)).toEqual({ render: true })
	})

	// The defining behaviour: an isolated burst of editing renders AFTER the burst, so the thumbnail is
	// of the finished board rather than of its first stroke.
	it('renders after the last edit of a burst, not the first', () => {
		const debouncer = makeDebouncer()

		expect(debouncer.onPersist(0)).toBe(30_000)
		debouncer.onPersist(8_000)
		debouncer.onPersist(16_000)
		// Deadline is now 16s + 30s, not 0s + 30s.
		expect(debouncer.onAlarm(30_000)).toEqual({ render: false, reArmAt: 46_000 })
		expect(debouncer.onAlarm(46_000)).toEqual({ render: true })
	})

	// Pure debounce would never render a board that is never left alone.
	it('renders under sustained editing when the max wait expires', () => {
		// Seven minutes of unbroken editing, against a five minute max wait.
		const { renderTimes } = simulate({ persistEveryMs: PERSIST, forMs: 7 * 60_000 })

		// One render forced by the max wait at t=5min, then one 30s after the last edit at t=416s.
		expect(renderTimes).toEqual([MAX_WAIT, 446_000])
	})

	// The max wait is measured from the first persist of a session, not from each persist, or a board
	// edited without pause would push it out forever alongside the debounce.
	it('measures the max wait from the first persist since the last render', () => {
		const debouncer = makeDebouncer()

		debouncer.onPersist(0)
		for (let t = PERSIST; t < MAX_WAIT; t += PERSIST) {
			debouncer.onPersist(t)
		}

		// Capped at the max wait rather than the last persist + debounce.
		expect(debouncer.onAlarm(MAX_WAIT - 1)).toEqual({ render: false, reArmAt: MAX_WAIT })
		expect(debouncer.onAlarm(MAX_WAIT)).toEqual({ render: true })
	})

	// An evicted object loses the deadline but not the alarm — and because the alarm always carries
	// the real deadline, an alarm with nothing in memory means the deadline genuinely arrived.
	it('renders when an alarm arrives with no deadline in memory', () => {
		const debouncer = makeDebouncer()

		expect(debouncer.onAlarm(123_456)).toEqual({ render: true })
	})

	// The point of arming the alarm on every persist. Because the alarm carries the deadline itself
	// rather than a lower bound on it, a revived object renders once, at the right time — leave the
	// alarm behind the deadline and it renders early and then again when editing settles.
	it('renders once at the same deadline after eviction as without it', () => {
		const burst = { persistEveryMs: PERSIST, forMs: 40_000 }
		const live = simulate(burst)
		const revived = simulate({ ...burst, evictBeforeAlarm: true })
		expect(live.renderTimes).toEqual([70_000])
		expect(revived.renderTimes).toEqual(live.renderTimes)
		expect(revived.alarmFires).toBe(1)
	})

	it('starts a fresh cycle after a render', () => {
		const debouncer = makeDebouncer()
		debouncer.onPersist(0)
		expect(debouncer.onAlarm(30_000)).toEqual({ render: true })
		expect(debouncer.onPersist(400_000)).toBe(430_000)
	})

	// The cost claim the design rests on. Ten minutes of unbroken editing is 76 persists, which a 30s
	// throttle would turn into roughly 20 renders (two per window). The debounce pays only for max-wait
	// expiries plus one trailing render.
	it('renders twice over ten minutes of eight-second persists', () => {
		const { renders, persists } = simulate({ persistEveryMs: PERSIST, forMs: 10 * 60_000 })

		expect(persists).toBe(76)
		expect(renders).toBe(2)
	})

	// The common case in production, where the measured mean gap between a board's persists (~39s) is
	// longer than the debounce window: a board is edited in a short burst and then left alone. Every
	// mechanism costs one render here — which is why the debounce is not a saving on bursty boards,
	// only on sustained ones. It still renders the *finished* burst rather than its first stroke.
	it('costs exactly one render for an isolated burst', () => {
		const { renderTimes } = simulate({ persistEveryMs: PERSIST, forMs: 24_000 })

		// Last edit at t=24s, render 30s later.
		expect(renderTimes).toEqual([54_000])
	})

	it('never re-arms a scheduled alarm during uninterrupted editing', () => {
		const { reArms, alarmFires, renders } = simulate({
			persistEveryMs: PERSIST,
			forMs: 10 * 60_000,
		})
		expect(reArms).toBe(0)
		expect(alarmFires).toBe(renders)
		expect(alarmFires).toBe(2)
	})
})
