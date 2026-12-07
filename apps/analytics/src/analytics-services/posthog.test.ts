import posthog from 'posthog-js'
import { posthogService } from './posthog'

vi.mock('posthog-js', () => ({
	default: {
		init: vi.fn(),
		opt_in_capturing: vi.fn(),
		opt_out_capturing: vi.fn(),
		clear_opt_in_out_capturing: vi.fn(),
		setPersonProperties: vi.fn(),
		identify: vi.fn(),
		capture: vi.fn(),
		get_property: vi.fn(),
		get_distinct_id: vi.fn(),
		has_opted_out_capturing: vi.fn(),
	},
}))

beforeEach(() => {
	vi.mocked(posthog.has_opted_out_capturing).mockReturnValue(false)
})

const submission = {
	enquiry_type: 'business-license',
	prospectId: 'e5707a9e-2487-4d5e-a3a5-e97d0d51bdc3',
	user_email: ' Jane@Example.com ',
	user_first_name: 'Jane',
}

afterEach(() => {
	posthogService.disable()
	vi.resetAllMocks()
})

describe('copy identity snapshot', () => {
	test('omits identity when SDK consent changed outside the analytics service', () => {
		posthogService.enable()
		vi.mocked(posthog.has_opted_out_capturing).mockReturnValue(true)
		expect(posthogService.getCopyIdentity()).toBeUndefined()
		expect(posthog.get_distinct_id).not.toHaveBeenCalled()
	})

	test('reads the current SDK identity only while consent is enabled', () => {
		vi.mocked(posthog.get_distinct_id).mockReturnValue('019b82ce-69f3-74f6-9e12-7c1de184c1dc')
		expect(posthogService.getCopyIdentity()).toBeUndefined()
		expect(posthog.get_distinct_id).not.toHaveBeenCalled()
		posthogService.enable()
		expect(posthogService.getCopyIdentity()).toEqual({
			posthog_distinct_id: '019b82ce-69f3-74f6-9e12-7c1de184c1dc',
			posthog_is_identified: false,
		})
		vi.mocked(posthog.get_property).mockReturnValue('signed-in-account')
		vi.mocked(posthog.get_distinct_id).mockReturnValue('signed-in-account')
		expect(posthogService.getCopyIdentity()).toEqual({
			posthog_distinct_id: 'signed-in-account',
			posthog_is_identified: true,
		})
		posthogService.disable()
		expect(posthogService.getCopyIdentity()).toBeUndefined()
	})

	test.each(['', 'person@example.com', 'https://example.com/', ' ID ', 'a'.repeat(201)])(
		'ignores unsafe or unavailable SDK IDs: %s',
		(distinctId) => {
			posthogService.enable()
			vi.mocked(posthog.get_distinct_id).mockReturnValue(distinctId)
			expect(posthogService.getCopyIdentity()).toBeUndefined()
		}
	)

	test('allows copy delivery to continue when the SDK is not ready', () => {
		posthogService.enable()
		vi.mocked(posthog.get_distinct_id).mockImplementation(() => {
			throw new Error('SDK not ready')
		})
		expect(posthogService.getCopyIdentity()).toBeUndefined()
	})
})

describe('PostHog consent transitions', () => {
	test('starts cookieless capture when a new visitor rejects cookies', () => {
		posthogService.initialize()
		expect(posthog.init).toHaveBeenCalledWith(
			expect.any(String),
			expect.objectContaining({ cookieless_mode: 'on_reject' })
		)
		posthogService.disable('opted-out')
		expect(posthog.opt_out_capturing).toHaveBeenCalledOnce()
		expect(posthog.setPersonProperties).not.toHaveBeenCalled()
	})

	test('keeps unanswered consent pending rather than treating it as a rejection', () => {
		posthogService.disable('unknown')
		expect(posthog.clear_opt_in_out_capturing).toHaveBeenCalledOnce()
		expect(posthog.opt_out_capturing).not.toHaveBeenCalled()
	})

	test('identifies an account only after consent', () => {
		posthogService.identify('account-123', { email: 'jane@example.com' })
		expect(posthog.identify).not.toHaveBeenCalled()
		posthogService.enable()
		posthogService.identify('account-123', { email: 'jane@example.com' })
		expect(posthog.identify).toHaveBeenCalledWith('account-123', {
			email: 'jane@example.com',
			analytics_consent: true,
		})
	})
})

describe('posthogService.trackFormSubmission', () => {
	test('identifies the submitter by opaque prospect id and records the form', () => {
		posthogService.enable()
		posthogService.trackFormSubmission(submission)

		expect(posthog.identify).toHaveBeenCalledWith(submission.prospectId, {
			email: 'jane@example.com',
			analytics_consent: true,
		})
		expect(posthog.capture).toHaveBeenCalledWith('form submitted', { form: 'business-license' })
	})

	test('does not identify without analytics consent', () => {
		posthogService.trackFormSubmission(submission)

		expect(posthog.identify).not.toHaveBeenCalled()
		expect(posthog.capture).toHaveBeenCalledWith('form submitted', { form: 'business-license' })
	})

	test('refreshes consent metadata for a returning prospect after consent is granted again', () => {
		posthogService.enable()
		posthogService.trackFormSubmission(submission)
		posthogService.disable('opted-out')
		expect(posthog.setPersonProperties).toHaveBeenLastCalledWith({ analytics_consent: false })

		vi.mocked(posthog.get_property).mockReturnValue(submission.prospectId)
		posthogService.enable()
		posthogService.trackFormSubmission(submission)

		expect(posthog.identify).toHaveBeenLastCalledWith(submission.prospectId, {
			email: 'jane@example.com',
			analytics_consent: true,
		})
	})
})

test.each([undefined, 'jane@example.com', 'invalid'])(
	'does not identify an invalid prospect ID (%s)',
	(prospectId) => {
		posthogService.enable()
		posthogService.trackFormSubmission({ ...submission, prospectId })
		expect(posthog.identify).not.toHaveBeenCalled()
	}
)
test('does not replace a different signed-in user ID with the prospect ID', () => {
	posthogService.enable()
	vi.mocked(posthog.get_property).mockReturnValue('account-123')
	posthogService.trackFormSubmission(submission)
	expect(posthog.identify).not.toHaveBeenCalled()
	expect(posthog.capture).toHaveBeenCalledWith('form submitted', { form: 'business-license' })
})
