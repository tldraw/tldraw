import { defineMessages, TLShape, useEditor, useValue } from '@tldraw/editor'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { normalizeLinkUrl } from '../../utils/linkUrl'
import { isShapeWithLink, TLShapeWithLink } from '../../utils/shapes/shapes'
import { TLUiDialogProps } from '../context/dialogs'
import { F } from '../context/i18n'
import { TldrawUiButton } from './primitives/Button/TldrawUiButton'
import { TldrawUiButtonLabel } from './primitives/Button/TldrawUiButtonLabel'
import {
	TldrawUiDialogBody,
	TldrawUiDialogCloseButton,
	TldrawUiDialogFooter,
	TldrawUiDialogHeader,
	TldrawUiDialogTitle,
} from './primitives/TldrawUiDialog'
import { TldrawUiInput } from './primitives/TldrawUiInput'

function getUrlInputState(url: string) {
	const normalized = normalizeLinkUrl(url)
	return { actual: url, safe: normalized ?? '', valid: normalized !== null }
}

function assertShapeWithLink(shape: TLShape | null | undefined): asserts shape is TLShapeWithLink {
	if (!isShapeWithLink(shape)) {
		throw new Error('Shape is not a valid TLShapeWithLink')
	}
}

const messages = defineMessages({
	// `TldrawUiInput` takes its label as data, not as an element, so this one can't be an `<F>`.
	url: { id: 'edit-link-dialog.url', defaultMessage: 'URL' },
})

export const EditLinkDialog = memo(function EditLinkDialog({ onClose }: TLUiDialogProps) {
	const editor = useEditor()

	const selectedShape = useValue('selectedShape', () => editor.getOnlySelectedShape(), [editor])
	const hasShapeWithLink = isShapeWithLink(selectedShape)

	// The shape can be deleted or deselected from under the open dialog (a collaborator, or a
	// keypress reaching the canvas). Returning null on its own would leave an empty dialog frame.
	useEffect(() => {
		if (!hasShapeWithLink) onClose()
	}, [hasShapeWithLink, onClose])

	if (!hasShapeWithLink) {
		return null
	}

	return <EditLinkDialogInner onClose={onClose} selectedShape={selectedShape} />
})

export const EditLinkDialogInner = memo(function EditLinkDialogInner({
	onClose,
	selectedShape,
}: TLUiDialogProps & { selectedShape: TLShapeWithLink }) {
	const editor = useEditor()

	const rInput = useRef<HTMLInputElement>(null)

	useEffect(() => {
		editor.timers.requestAnimationFrame(() => rInput.current?.focus())
	}, [editor])

	const rInitialValue = useRef(selectedShape.props.url)

	const [urlInputState, setUrlInputState] = useState(() => {
		const { safe } = getUrlInputState(selectedShape.props.url)
		return { actual: safe, safe, valid: true }
	})

	const [showInvalid, setShowInvalid] = useState(false)

	const handleChange = useCallback((rawValue: string) => {
		setUrlInputState(getUrlInputState(rawValue))
		setShowInvalid(false)
	}, [])

	const handleClear = useCallback(() => {
		const onlySelectedShape = editor.getOnlySelectedShape()
		if (!onlySelectedShape) return
		assertShapeWithLink(onlySelectedShape)
		editor.updateShapes([
			{ id: onlySelectedShape.id, type: onlySelectedShape.type, props: { url: '' } },
		])
		onClose()
	}, [editor, onClose])

	const handleComplete = useCallback(() => {
		const onlySelectedShape = editor.getOnlySelectedShape()

		if (!onlySelectedShape) return
		assertShapeWithLink(onlySelectedShape)

		// Enter reaches here even while the save button is disabled.
		if (!urlInputState.valid) {
			setShowInvalid(true)
			rInput.current?.focus()
			return
		}

		if (onlySelectedShape.props.url !== urlInputState.safe) {
			editor.updateShapes([
				{
					id: onlySelectedShape.id,
					type: onlySelectedShape.type,
					props: { url: urlInputState.safe },
				},
			])
		}
		onClose()
	}, [editor, onClose, urlInputState])

	const handleCancel = useCallback(() => {
		onClose()
	}, [onClose])

	const isEmpty = urlInputState.valid && urlInputState.safe === ''
	// Only an empty field clears a link, so a typo can't delete it.
	const isRemoving = !!rInitialValue.current && isEmpty

	return (
		<>
			<TldrawUiDialogHeader>
				<TldrawUiDialogTitle>
					<F defaultMessage="Edit link" id="edit-link-dialog.title" />
				</TldrawUiDialogTitle>
				<TldrawUiDialogCloseButton />
			</TldrawUiDialogHeader>
			<TldrawUiDialogBody>
				<div className="tlui-edit-link-dialog">
					<TldrawUiInput
						ref={rInput}
						className="tlui-edit-link-dialog__input"
						label={messages.url.id}
						autoFocus
						autoSelect
						placeholder="https://example.com"
						value={urlInputState.actual}
						onValueChange={handleChange}
						onComplete={handleComplete}
						onCancel={handleCancel}
					/>
					<div>
						{showInvalid ? (
							<F defaultMessage="A link must be a valid URL." id="edit-link-dialog.invalid-url" />
						) : (
							<F defaultMessage="Links will open in a new tab." id="edit-link-dialog.detail" />
						)}
					</div>
				</div>
			</TldrawUiDialogBody>
			<TldrawUiDialogFooter className="tlui-dialog__footer__actions">
				<TldrawUiButton type="normal" onClick={handleCancel} onTouchEnd={handleCancel}>
					<TldrawUiButtonLabel>
						<F defaultMessage="Cancel" id="edit-link-dialog.cancel" />
					</TldrawUiButtonLabel>
				</TldrawUiButton>
				{isRemoving ? (
					<TldrawUiButton type="danger" onTouchEnd={handleClear} onClick={handleClear}>
						<TldrawUiButtonLabel>
							<F defaultMessage="Clear" id="edit-link-dialog.clear" />
						</TldrawUiButtonLabel>
					</TldrawUiButton>
				) : (
					<TldrawUiButton
						type="primary"
						disabled={!urlInputState.valid || isEmpty}
						onTouchEnd={handleComplete}
						onClick={handleComplete}
					>
						<TldrawUiButtonLabel>
							<F defaultMessage="Continue" id="edit-link-dialog.save" />
						</TldrawUiButtonLabel>
					</TldrawUiButton>
				)}
			</TldrawUiDialogFooter>
		</>
	)
})
