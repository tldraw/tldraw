import { HistoryEntry, RecordsDiff } from '@tldraw/store'
import { BoxModel, TLPageId, TLRecord, TLShapeId } from '@tldraw/tlschema'
import { TLEventInfo } from './event-types'

/** @public */
export interface TLEventMap {
	// Lifecycle / Internal
	mount: []
	unmount: []
	'max-shapes': [{ name: string; pageId: TLPageId; count: number }]
	'confirm-open-link': [{ url: string }]
	change: [HistoryEntry<TLRecord>]
	update: []
	crash: [{ error: unknown }]
	'stop-camera-animation': []
	'stop-following': []
	'before-event': [TLEventInfo]
	event: [TLEventInfo]
	tick: [number]
	frame: [number]
	resize: [BoxModel]
	'select-all-text': [{ shapeId: TLShapeId }]
	'place-caret': [{ shapeId: TLShapeId; point: { x: number; y: number } }]
	'created-shapes': [TLRecord[]]
	'edited-shapes': [TLRecord[]]
	'deleted-shapes': [TLShapeId[]]
	edit: []
	dispose: []
	/**
	 * An operation was rejected by `onBeforeCommit` and its store changes reverted. `diff`, the
	 * rejected document changes, is there for local rejections only.
	 */
	'commit-rejected': [{ reason: string; source: 'local' | 'server'; diff?: RecordsDiff<TLRecord> }]
}

/** @public */
export type TLEventMapHandler<T extends keyof TLEventMap> = (...args: TLEventMap[T]) => void
