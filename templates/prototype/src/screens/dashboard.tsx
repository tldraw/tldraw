import { activity, currentAccount, metrics, weeklySeries } from './mock-data'

export default function Dashboard() {
	const max = Math.max(...weeklySeries)
	return (
		<div className="app">
			<nav className="app__nav">
				<div className="logo">Acme</div>
				<a className="active">Overview</a>
				<a>Reports</a>
				<a>Customers</a>
				<a>Settings</a>
			</nav>
			<main className="app__main">
				<header className="app__header">
					<h1>Overview</h1>
					<span className="avatar" style={{ background: currentAccount.avatarColor }}>
						{currentAccount.name[0]}
					</span>
				</header>
				<section className="metrics">
					{metrics.map((metric) => (
						<div key={metric.label} className="card">
							<p className="muted">{metric.label}</p>
							<p className="metric">{metric.value}</p>
							<p className={metric.change.startsWith('-') ? 'down' : 'up'}>{metric.change}</p>
						</div>
					))}
				</section>
				<section className="split">
					<div className="card">
						<h2>Weekly active users</h2>
						<div className="bars">
							{weeklySeries.map((value, i) => (
								<div key={i} className="bar" style={{ height: `${(value / max) * 100}%` }} />
							))}
						</div>
					</div>
					<div className="card">
						<h2>Activity</h2>
						<ul className="list">
							{activity.map((item) => (
								<li key={item.who + item.when}>
									<strong>{item.who}</strong> {item.what}
									<span className="muted"> · {item.when}</span>
								</li>
							))}
						</ul>
					</div>
				</section>
			</main>
		</div>
	)
}
