import { createUserId, InstancePresenceRecordType } from '@tldraw/tlschema'
import { defaultOverlayUtils } from '../../lib/defaultOverlayUtils'
import { CollaboratorHintOverlayUtil } from '../../lib/overlays/CollaboratorHintOverlayUtil'
import { TestEditor } from '../TestEditor'

let editor: TestEditor

function addVisiblePeer() {
	editor.store.put([
		InstancePresenceRecordType.create({
			id: InstancePresenceRecordType.createId('peer'),
			userId: createUserId('peer'),
			userName: 'Peer',
			currentPageId: editor.getCurrentPageId(),
			cursor: { x: 540, y: 360, rotation: 0, type: 'default' },
			lastActivityTimestamp: Date.now(),
		}),
	])
	expect(editor.getVisibleCollaboratorsOnCurrentPage()).toHaveLength(1)
}
beforeEach(() => {
	editor = new TestEditor({ overlayUtils: defaultOverlayUtils })
})

describe('CollaboratorHintOverlayUtil', () => {
	describe('isActive', () => {
		it('returns false when no collaborator cursors are off-screen', () => {
			addVisiblePeer()
			const util = editor.overlays.getOverlayUtil<CollaboratorHintOverlayUtil>('collaborator_hint')
			expect(util.isActive()).toBe(false)
		})

		it('returns true when a collaborator cursor is outside the viewport', () => {
			const pageId = editor.getCurrentPageId()
			// Place a cursor far off screen
			editor.store.put([
				InstancePresenceRecordType.create({
					id: InstancePresenceRecordType.createId('peer1'),
					userId: createUserId('peer1'),
					userName: 'Peer 1',
					currentPageId: pageId,
					cursor: { type: 'default', x: 100000, y: 100000, rotation: 0 },
					lastActivityTimestamp: Date.now(),
				}),
			])
			const util = editor.overlays.getOverlayUtil<CollaboratorHintOverlayUtil>('collaborator_hint')
			expect(util.isActive()).toBe(true)
		})
	})

	describe('getOverlays', () => {
		it('returns empty array when all collaborators are in viewport', () => {
			addVisiblePeer()
			const util = editor.overlays.getOverlayUtil<CollaboratorHintOverlayUtil>('collaborator_hint')
			expect(util.getOverlays()).toEqual([])
		})

		it('returns an overlay for each off-screen collaborator with correct props', () => {
			const pageId = editor.getCurrentPageId()
			const now = Date.now()
			editor.store.put([
				InstancePresenceRecordType.create({
					id: InstancePresenceRecordType.createId('peer1'),
					userId: createUserId('peer1'),
					userName: 'Peer 1',
					currentPageId: pageId,
					color: '#c00',
					cursor: { type: 'default', x: 100000, y: 100000, rotation: 0 },
					lastActivityTimestamp: now,
				}),
				InstancePresenceRecordType.create({
					id: InstancePresenceRecordType.createId('peer2'),
					userId: createUserId('peer2'),
					userName: 'Peer 2',
					currentPageId: pageId,
					color: '#0c0',
					cursor: { type: 'default', x: -100000, y: -100000, rotation: 0 },
					lastActivityTimestamp: now,
				}),
			])
			const util = editor.overlays.getOverlayUtil<CollaboratorHintOverlayUtil>('collaborator_hint')
			const overlays = util.getOverlays()
			expect(overlays).toHaveLength(2)
			const red = overlays.find((o) => o.props.color === '#c00')!.props
			const green = overlays.find((o) => o.props.color === '#0c0')!.props
			expect(red).toMatchObject({ x: 1075, y: 715 })
			expect(green).toMatchObject({ x: 5, y: 5 })
			expect(Math.cos(red.rotation)).toBeGreaterThan(0)
			expect(Math.sin(red.rotation)).toBeGreaterThan(0)
			expect(Math.cos(green.rotation)).toBeLessThan(0)
			expect(Math.sin(green.rotation)).toBeLessThan(0)
		})

		it('does not return overlays for inactive collaborators unless they should still be shown', () => {
			const pageId = editor.getCurrentPageId()
			const now = Date.now()
			editor.store.put([
				InstancePresenceRecordType.create({
					id: InstancePresenceRecordType.createId('peer1'),
					userId: createUserId('peer1'),
					userName: 'Peer 1',
					currentPageId: pageId,
					color: '#c00',
					cursor: { type: 'default', x: 100000, y: 100000, rotation: 0 },
					lastActivityTimestamp: now - 10 * 60 * 1000,
				}),
			])
			const util = editor.overlays.getOverlayUtil<CollaboratorHintOverlayUtil>('collaborator_hint')
			expect(util.getOverlays()).toEqual([])
		})

		it('does not return overlays for idle collaborators that are following us', () => {
			const pageId = editor.getCurrentPageId()
			const now = Date.now()
			editor.store.put([
				InstancePresenceRecordType.create({
					id: InstancePresenceRecordType.createId('peer1'),
					userId: createUserId('peer1'),
					userName: 'Peer 1',
					currentPageId: pageId,
					color: '#c00',
					cursor: { type: 'default', x: 100000, y: 100000, rotation: 0 },
					lastActivityTimestamp: now - 5 * 1000,
					followingUserId: editor.user.getRecordId(),
				}),
			])
			const util = editor.overlays.getOverlayUtil<CollaboratorHintOverlayUtil>('collaborator_hint')
			expect(util.getOverlays()).toEqual([])
		})
	})
})
