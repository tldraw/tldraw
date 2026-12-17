import { plans } from './mock-data'

export default function Pricing() {
	return (
		<main className="pricing">
			<div className="logo">Acme</div>
			<h1>Simple pricing</h1>
			<p className="muted">Start free. Upgrade when your team grows.</p>
			<section className="pricing__plans">
				{plans.map((plan) => (
					<div key={plan.name} className={plan.featured ? 'card plan plan--featured' : 'card plan'}>
						<h2>{plan.name}</h2>
						<p className="metric">{plan.price}</p>
						<ul className="list">
							{plan.features.map((feature) => (
								<li key={feature}>{feature}</li>
							))}
						</ul>
						<button className={plan.featured ? 'button button--primary' : 'button'}>
							Choose {plan.name}
						</button>
					</div>
				))}
			</section>
		</main>
	)
}
