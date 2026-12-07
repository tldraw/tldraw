/** What a video's object name is followed by in its first frame's. */
export const VIDEO_FRAME_SUFFIX = '-frame'

/**
 * The name a video's first frame is stored under in the uploads bucket: the video's own, with a
 * suffix. It's found by name rather than from the board, so saving one never edits the board.
 */
export function videoFrameObjectName(videoObjectName: string) {
	return `${videoObjectName}${VIDEO_FRAME_SUFFIX}`
}
