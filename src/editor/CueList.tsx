import { useCallback, useRef, useState } from 'react';

const ROW_HEIGHT = 34;
const VIEWPORT_HEIGHT = 320;
/** Rows rendered beyond the viewport so a fast scroll doesn't show gaps. */
const OVERSCAN = 6;

interface Props {
  /** Cue text in cue order — one row each. */
  cues: string[];
  onChange: (index: number, text: string) => void;
}

/**
 * The editable cue list.
 *
 * Windowed rather than fully rendered: a four-minute recording is several
 * hundred cues, and several hundred mounted text inputs make the whole rail
 * stutter while the user is trying to type in one of them. Rows are a fixed
 * height, which is what makes the windowing arithmetic a subtraction rather
 * than a measurement pass.
 *
 * Text is editable; timings are not, and there is no click-to-seek, no
 * playhead following, and no timeline representation.
 *
 * This component knows nothing about where it is mounted. The rail is a
 * 280-pixel-wide column and finding one wrong word among several hundred
 * rows by eye is genuinely awkward — this is the part of the feature most
 * likely to move once it meets a real recording, so keep it self-contained.
 */
export function CueList({ cues, onChange }: Props) {
  const [scrollTop, setScrollTop] = useState(0);
  const viewportRef = useRef<HTMLDivElement>(null);

  const onScroll = useCallback(() => {
    setScrollTop(viewportRef.current?.scrollTop ?? 0);
  }, []);

  const first = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const last = Math.min(
    cues.length,
    Math.ceil((scrollTop + VIEWPORT_HEIGHT) / ROW_HEIGHT) + OVERSCAN,
  );
  const visible = cues.slice(first, last);

  if (cues.length === 0) return null;

  return (
    <div
      ref={viewportRef}
      onScroll={onScroll}
      className="rounded-md border border-border overflow-y-auto"
      style={{ maxHeight: VIEWPORT_HEIGHT }}
    >
      <div style={{ height: cues.length * ROW_HEIGHT, position: 'relative' }}>
        <div
          style={{
            position: 'absolute',
            top: first * ROW_HEIGHT,
            left: 0,
            right: 0,
          }}
        >
          {visible.map((text, i) => {
            const index = first + i;
            return (
              <div
                key={index}
                className="flex items-center gap-1.5 px-1.5"
                style={{ height: ROW_HEIGHT }}
              >
                <span className="w-6 shrink-0 text-right text-[10px] font-mono text-muted-foreground tabular-nums">
                  {index + 1}
                </span>
                <input
                  type="text"
                  value={text}
                  onChange={(e) => onChange(index, e.target.value)}
                  spellCheck
                  className="flex-1 min-w-0 bg-transparent text-xs px-1.5 py-1 rounded border border-transparent hover:border-border focus:border-foreground/50 focus:outline-none"
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
