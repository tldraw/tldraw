import Cookies from 'js-cookie'
import { CommonRoomTracker } from '../../../../internal/shared/common-room-tracker'
import { getExternalReferrerHostname } from '../utils/attribution'
import { copyEventMetadata, isProspectId, type CopyCodeEvent } from '../utils/copy-event'
import { AnalyticsService } from './analytics-service'
import { posthogService } from './posthog'

const COMMON_ROOM_ENABLED_HOSTNAMES = ['tldraw.dev']
const PENDING_REVOCATIONS = 'tl_copy_revocations'
const MAX_OUTBOX = 20

interface Outgoing {
	body: string
	fallbackBody?: string
	revocation: boolean
	shouldDeliver(): boolean
}

class CommonRoomAnalyticsService extends AnalyticsService {
	private configured = false
	private copyVisitorId: string | undefined
	/**
	 * Hostname of the external referrer this page load arrived from, until one page view reports
	 * it. document.referrer keeps naming it after client-side navigation, so later views must not.
	 */
	private landingReferrer: string | undefined
	private generation = 0
	private tracker = new CommonRoomTracker()
	/** Unsent receipts and revocations wait here for the next event, never for a timer. */
	private outbox: Outgoing[] = []
	private inFlight = new Set<Outgoing>()
	private listening = false

	override initialize() {
		this.configured = COMMON_ROOM_ENABLED_HOSTNAMES.includes(window.location.hostname)
		if (!this.configured) return
		this.landingReferrer = getExternalReferrerHostname(document.referrer, window.location.hostname)
		// A revocation that couldn't be sent before the last page closed is due on this load.
		this.outbox = this.loadRevocations().map((body) => ({
			body,
			revocation: true,
			shouldDeliver: () => true,
		}))
		if (!this.listening) {
			this.listening = true
			window.addEventListener('online', () => this.flush())
		}
		this.flush()
	}

	override enable() {
		if (!this.configured || this.isEnabled) return
		this.flush()
		const saved = Cookies.get('tl_copy_visitor')
		this.copyVisitorId = isProspectId(saved) ? saved : crypto.randomUUID()
		this.saveCopyVisitorId()
		this.isEnabled = this.tracker.enable({
			watchPageChanges: true,
			decoratePageUrl: (url) => {
				const page = new URL(url)
				// Both are visitor-controlled on the way in; only values set here are reported.
				page.searchParams.delete('tl_copy_visitor')
				page.searchParams.delete('tl_ref')
				if (this.copyVisitorId) page.searchParams.set('tl_copy_visitor', this.copyVisitorId)
				// Cleared on first use: the tracker calls this once for each page view it reports.
				if (this.landingReferrer) {
					page.searchParams.set('tl_ref', this.landingReferrer)
					this.landingReferrer = undefined
				}
				return page.href
			},
		})
		if (!this.isEnabled) this.clearCopyVisitorId()
	}

	override disable() {
		if (!this.configured) return
		this.generation++
		this.revokeCopyIdentity()
		this.clearCopyVisitorId()
		this.tracker.disable()
		this.isEnabled = false
	}

	override dispose() {
		this.disable()
	}

	override identify(_userId: string, properties?: { [key: string]: any }) {
		if (!this.isEnabled) return
		this.revokeCopyIdentity()
		if (typeof properties?.email !== 'string') return
		this.tracker.identify({ email: properties.email, name: properties.name })
	}

	override reset() {
		if (!this.isEnabled) return
		this.generation++
		this.revokeCopyIdentity()
		this.copyVisitorId = crypto.randomUUID()
		this.saveCopyVisitorId()
		this.isEnabled = this.tracker.reset()
		if (!this.isEnabled) this.clearCopyVisitorId()
	}

	private saveCopyVisitorId() {
		if (!this.copyVisitorId) return
		Cookies.set('tl_copy_visitor', this.copyVisitorId, {
			expires: 180,
			path: '/',
			sameSite: 'Lax',
			secure: true,
		})
	}

	private clearCopyVisitorId() {
		this.copyVisitorId = undefined
		Cookies.remove('tl_copy_visitor', { path: '/' })
	}

	private revokeCopyIdentity() {
		if (!this.copyVisitorId) return
		// Revocations must survive tracking withdrawal or a change of visitor, and go first.
		this.queue({
			body: JSON.stringify({
				event: 'revoke_copy_identity',
				visitor_id: this.copyVisitorId,
				timestamp: new Date().toISOString(),
			}),
			revocation: true,
			shouldDeliver: () => true,
		})
	}

	getCopyVisitorId(): string | undefined {
		return this.isEnabled ? this.copyVisitorId : undefined
	}

	override trackCopyCode(data: CopyCodeEvent) {
		const visitorId = this.getCopyVisitorId()
		if (!visitorId) return
		const identity = posthogService.getCopyIdentity()
		const receipt = {
			event: 'click_copy_code',
			visitor_id: visitorId,
			analytics_consent: true,
			...copyEventMetadata(data),
		}
		const generation = this.generation
		this.queue({
			body: JSON.stringify(identity ? { ...receipt, identity } : receipt),
			fallbackBody: identity ? JSON.stringify(receipt) : undefined,
			revocation: false,
			shouldDeliver: () => this.isEnabled && generation === this.generation,
		})
	}

	private queue(item: Outgoing) {
		if (item.revocation) this.outbox.unshift(item)
		else this.outbox.push(item)
		// Bound memory if the receiver stays unreachable; the oldest copy receipt goes first.
		while (this.outbox.length > MAX_OUTBOX) {
			const oldestCopy = this.outbox.findIndex((pending) => !pending.revocation)
			this.outbox.splice(oldestCopy === -1 ? this.outbox.length - 1 : oldestCopy, 1)
		}
		this.saveRevocations()
		this.flush()
	}

	/**
	 * Send everything pending that isn't already on its way. Each item is sent straight away; one
	 * that fails waits for the next event that shows delivery may now work: a new copy or
	 * revocation, a page view, consent, the browser coming back online or, for revocations, the
	 * next page load. A retry reuses the original serialized body.
	 */
	private flush() {
		for (const item of [...this.outbox]) void this.attempt(item)
	}

	private async attempt(item: Outgoing) {
		if (this.inFlight.has(item)) return
		if (!item.shouldDeliver()) return this.remove(item)
		this.inFlight.add(item)
		try {
			if (await this.send(item)) this.remove(item)
		} finally {
			this.inFlight.delete(item)
		}
	}

	private remove(item: Outgoing) {
		const index = this.outbox.indexOf(item)
		if (index !== -1) this.outbox.splice(index, 1)
		if (item.revocation) this.saveRevocations()
	}

	/** True once settled (accepted or permanently rejected); false to wait for the next event. */
	private async send(item: Outgoing) {
		const post = () =>
			fetch('/api/website-events', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: item.body,
				keepalive: true,
				signal: AbortSignal.timeout(5000),
			})
		try {
			let response = await post()
			if (response.status === 400 && item.fallbackBody !== undefined) {
				// Older receivers reject the optional identity field; preserve the copy receipt.
				item.body = item.fallbackBody
				item.fallbackBody = undefined
				if (!item.shouldDeliver()) return true
				response = await post()
			}
			return response.ok || (response.status < 500 && response.status !== 429)
		} catch {
			return false
		}
	}

	private loadRevocations(): string[] {
		// This hosted bundle has no @tldraw/utils; both storage helpers here catch their own failures.
		try {
			// eslint-disable-next-line tldraw/no-direct-storage
			const saved: unknown = JSON.parse(localStorage.getItem(PENDING_REVOCATIONS) ?? '[]')
			return Array.isArray(saved)
				? saved.filter((body): body is string => typeof body === 'string').slice(0, MAX_OUTBOX)
				: []
		} catch {
			return []
		}
	}

	private saveRevocations() {
		try {
			const bodies = this.outbox.filter((item) => item.revocation).map((item) => item.body)
			// eslint-disable-next-line tldraw/no-direct-storage
			if (bodies.length) localStorage.setItem(PENDING_REVOCATIONS, JSON.stringify(bodies))
			// eslint-disable-next-line tldraw/no-direct-storage
			else localStorage.removeItem(PENDING_REVOCATIONS)
		} catch {
			/* Storage can be unavailable; this page's own events still flush the outbox. */
		}
	}

	override trackPageview() {
		this.tracker.page()
		this.flush()
	}

	override trackFormSubmission(data: {
		copyVisitorId?: string
		previousCopyVisitorId?: string
		enquiry_type: string
		page_category?: string
		company_size?: string
		company_website?: string
		user_email?: string
		user_email_sha256?: string
		user_first_name?: string
		user_last_name?: string
		user_phone_number?: string
	}) {
		if (!this.isEnabled || !data.user_email) return
		if (
			data.previousCopyVisitorId !== undefined &&
			data.previousCopyVisitorId !== this.copyVisitorId
		)
			return
		this.revokeCopyIdentity()
		if (isProspectId(data.copyVisitorId) && data.previousCopyVisitorId === this.copyVisitorId) {
			if (this.copyVisitorId !== data.copyVisitorId) {
				this.generation++
				this.copyVisitorId = data.copyVisitorId
				this.saveCopyVisitorId()
				this.isEnabled = this.tracker.reset()
				if (!this.isEnabled) this.clearCopyVisitorId()
			}
		}
		const name = [data.user_first_name, data.user_last_name].filter(Boolean).join(' ')
		this.tracker.form({ email: data.user_email, name: name || undefined })
	}
}

export const commonRoomService = new CommonRoomAnalyticsService()
