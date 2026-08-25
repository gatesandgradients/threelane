/**
 * Public surface of the shared captions module.
 *
 * Both halves of the app import from here and nowhere deeper: the renderer
 * for the preview canvas, the main process for the exporter. If this logic
 * ever grows a second copy on either side, captions quietly regress into a
 * preview that lies about the export — which is the whole reason this
 * directory exists.
 */

export type {
  CaptionScene,
  CaptionTrackPlacement,
  Cue,
  CutRange,
  SceneCues,
  TranscriptWord,
  WordCue,
} from './types';

export type {
  CaptionsEvent,
  CaptionsStatus,
  TrackTranscript,
} from './transport';

export {
  CAPTION_BOX,
  CAPTION_STYLE,
  CUE_TIMING,
  captionBoxRect,
  captionMetrics,
  type CaptionBoxRect,
} from './style';
export { readCaptionFontMetrics, type CaptionFontMetrics } from './fontMetrics';
export { chunkWords } from './chunk';
export { applyCueEdits, cueTexts } from './edits';
export {
  resolveSceneCues,
  sceneLocalMs,
  splitCuesBySubScene,
  survivingRanges,
  type ResolveCaptionsInput,
} from './timeline';
export { sanitizeCaptionLine, toSubtitleFile } from './subtitles';
