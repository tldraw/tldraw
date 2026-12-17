import { useState } from 'react'
import { currentAccount } from './mock-data'

export default function SignIn() {
	const [email, setEmail] = useState(currentAccount.email)
	const [sent, setSent] = useState(false)

	return (
		<main className="sign-in">
			<section className="sign-in__card">
				<div className="logo">Acme</div>
				<h1>Sign in</h1>
				{sent ? (
					<p className="muted">We sent a sign-in link to {email}.</p>
				) : (
					<form
						onSubmit={(event) => {
							event.preventDefault()
							setSent(true)
						}}
					>
						<label>
							Work email
							<input value={email} onChange={(event) => setEmail(event.target.value)} />
						</label>
						<button className="button button--primary" type="submit">
							Continue with email
						</button>
						<button className="button" type="button">
							Continue with SSO
						</button>
					</form>
				)}
			</section>
		</main>
	)
}
