import { RecordType, UnknownRecord } from '@tldraw/store'
import { ObjectDiff, applyObjectDiff, diffRecord } from './diff'
import { TLSyncError, TLSyncErrorCloseEventReason } from './TLSyncClient'

/** @internal */
export function diffAndValidateRecord<R extends UnknownRecord>(
	prevState: R,
	newState: R,
	recordType: RecordType<R, any>,
	legacyAppendMode = false
): [ObjectDiff, R] | undefined {
	const diff = diffRecord(prevState, newState, legacyAppendMode)
	if (!diff) return
	const validated = validateRecord(newState, recordType)
	if (validated === newState) return [diff, newState]
	const actualDiff = diffRecord(prevState, validated, legacyAppendMode)
	return actualDiff ? [actualDiff, validated] : undefined
}

/** @internal */
export function applyAndDiffRecord<R extends UnknownRecord>(
	prevState: R,
	diff: ObjectDiff,
	recordType: RecordType<R, any>,
	legacyAppendMode = false
): [ObjectDiff, R] | undefined {
	const newState = applyObjectDiff(prevState, diff)
	if (newState === prevState) return
	return diffAndValidateRecord(prevState, newState, recordType, legacyAppendMode)
}

/** @internal */
export function validateRecord<R extends UnknownRecord>(state: R, recordType: RecordType<R, any>) {
	try {
		const validated = recordType.validate(state)
		if (
			validated !== state &&
			(validated.id !== state.id || validated.typeName !== state.typeName)
		) {
			throw new Error('Validation changed the record ID or type')
		}
		return validated
	} catch (error: any) {
		throw new TLSyncError(error.message, TLSyncErrorCloseEventReason.INVALID_RECORD)
	}
}
