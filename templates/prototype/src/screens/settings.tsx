import { useState } from 'react'
import { currentAccount } from './mock-data'

export default function Settings() {
	const [notifications, setNotifications] = useState(true)
	const [digest, setDigest] = useState(false)

	return (
		<div className="app">
			<nav className="app__nav">
				<div className="logo">Acme</div>
				<a>Overview</a>
				<a>Reports</a>
				<a>Customers</a>
				<a className="active">Settings</a>
			</nav>
			<main className="app__main">
				<header className="app__header">
					<h1>Settings</h1>
				</header>
				<section className="card form">
					<h2>Profile</h2>
					<label>
						Name
						<input defaultValue={currentAccount.name} />
					</label>
					<label>
						Email
						<input defaultValue={currentAccount.email} />
					</label>
					<p className="muted">Plan: {currentAccount.plan}</p>
				</section>
				<section className="card form">
					<h2>Notifications</h2>
					<label className="toggle">
						<input
							type="checkbox"
							checked={notifications}
							onChange={(event) => setNotifications(event.target.checked)}
						/>
						Mentions and replies
					</label>
					<label className="toggle">
						<input
							type="checkbox"
							checked={digest}
							onChange={(event) => setDigest(event.target.checked)}
						/>
						Weekly digest
					</label>
					<button className="button button--primary">Save changes</button>
				</section>
			</main>
		</div>
	)
}
