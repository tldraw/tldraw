import { useState } from 'react'
import { onboardingSteps } from './mock-data'

export default function Onboarding() {
	const [step, setStep] = useState(0)
	const current = onboardingSteps[step]
	const last = step === onboardingSteps.length - 1

	return (
		<main className="onboarding">
			<div className="onboarding__dots">
				{onboardingSteps.map((s, i) => (
					<span key={s.title} className={i === step ? 'dot dot--active' : 'dot'} />
				))}
			</div>
			<div className="onboarding__art" />
			<h1>{current.title}</h1>
			<p className="muted">{current.body}</p>
			<button className="button button--primary" onClick={() => setStep((s) => (last ? 0 : s + 1))}>
				{last ? 'Get started' : 'Next'}
			</button>
		</main>
	)
}
