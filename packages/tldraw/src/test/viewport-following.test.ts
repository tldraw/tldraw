import { PageRecordType, InstancePresenceRecordType, TLUserId, createUserId } from '@tldraw/editor'
import { TestEditor } from './TestEditor'

let editor: TestEditor

beforeEach(() => {
	editor = new TestEditor()
})

describe('When following a user', () => {
	it('keeps following a leader whose own leader is missing', () => {
		const pageId = editor.getCurrentPageId()
		const leaderId = createUserId('leader')
		const leadersLeaderId = createUserId('leaders-leader')
		const presence = (userId: TLUserId, followingUserId: TLUserId | null) =>
			InstancePresenceRecordType.create({
				id: InstancePresenceRecordType.createId(userId),
				userId,
				userName: userId,
				currentPageId: pageId,
				followingUserId,
				camera: { x: 0, y: 0, z: 1 },
				screenBounds: { x: 0, y: 0, w: 1080, h: 720 },
				lastActivityTimestamp: Date.now(),
			})

		// the leader follows someone whose presence we don't have
		editor.store.put([presence(leaderId, leadersLeaderId)])
		editor.startFollowingUser(leaderId)
		expect(editor.getInstanceState().followingUserId).toBe(leaderId)

		// the leader's leader shows up, then leaves again
		editor.store.put([presence(leadersLeaderId, null)])
		expect(editor.getInstanceState().followingUserId).toBe(leaderId)
		editor.store.remove([InstancePresenceRecordType.createId(leadersLeaderId)])
		expect(editor.getInstanceState().followingUserId).toBe(leaderId)
	})

	const id = createUserId('leader')
	function addLeader() {
		const leader = InstancePresenceRecordType.create({
			id: InstancePresenceRecordType.createId(id),
			userId: id,
			userName: 'Leader',
			currentPageId: editor.getCurrentPageId(),
			camera: { x: 0, y: 0, z: 1 },
			screenBounds: { x: 0, y: 0, w: 1080, h: 720 },
			lastActivityTimestamp: Date.now(),
		})
		editor.store.put([leader])
		return leader
	}
	it('starts and stops following a present user', () => {
		addLeader()
		expect(editor.getInstanceState().followingUserId).toBeNull()
		editor.startFollowingUser(id)
		expect(editor.getInstanceState().followingUserId).toBe(id)
		editor.stopFollowingUser()
		expect(editor.getInstanceState().followingUserId).toBeNull()
	})
	it('stops following after a local camera move', () => {
		addLeader()
		editor.startFollowingUser(id)
		expect(editor.getInstanceState().followingUserId).toBe(id)
		editor.setCamera({ x: 200, y: 100, z: 1 })
		expect(editor.getInstanceState().followingUserId).toBeNull()
	})
	it('tracks the remote camera without ending follow mode', () => {
		const leader = addLeader()
		editor.startFollowingUser(id)
		editor.emit('frame', 16)
		editor.store.put([{ ...leader, camera: { x: 150, y: 200, z: 1 } }])
		editor.emit('frame', 16)
		expect(editor.getCamera()).toMatchObject({ x: 150, y: 200, z: 1 })
		expect(editor.getInstanceState().followingUserId).toBe(id)
	})
	it('interrupts a local camera animation to follow the leader', () => {
		const leader = addLeader()
		editor.store.put([{ ...leader, camera: { x: 200, y: 100, z: 1 } }])
		editor.setCamera({ x: -900, y: -900, z: 1 }, { animation: { duration: 100 } })
		editor.forceTick()
		expect(editor.getCamera().x).toBeLessThan(0)
		editor.startFollowingUser(id)
		for (let i = 0; i < 30; i++) {
			editor.emit('frame', 16)
			editor.forceTick()
		}
		expect(editor.getCamera()).toCloselyMatchObject({ x: 200, y: 100, z: 1 })
		expect(editor.getInstanceState().followingUserId).toBe(id)
	})
	it.each(['local', 'remote'])('responds to a %s page change during follow', (source) => {
		const page = PageRecordType.createId('new')
		editor.createPage({ id: page, name: 'New page' })
		const leader = addLeader()
		editor.startFollowingUser(id)
		expect(editor.getInstanceState().followingUserId).toBe(id)
		if (source === 'local') editor.setCurrentPage(page)
		else editor.store.put([{ ...leader, currentPageId: page }])
		expect(editor.getCurrentPageId()).toBe(page)
		expect(editor.getInstanceState().followingUserId).toBe(source === 'local' ? null : id)
	})
})
