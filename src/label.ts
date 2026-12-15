/** Pure helpers: the per-session badge and the text that goes into titles. */

const BADGES: { emoji: string; ascii: string; ansi: number }[] = [
  { emoji: "🟥", ascii: "[R]", ansi: 196 },
  { emoji: "🟧", ascii: "[O]", ansi: 208 },
  { emoji: "🟨", ascii: "[Y]", ansi: 220 },
  { emoji: "🟩", ascii: "[G]", ansi: 41 },
  { emoji: "🟦", ascii: "[B]", ansi: 33 },
  { emoji: "🟪", ascii: "[P]", ansi: 135 },
  { emoji: "🟫", ascii: "[N]", ansi: 137 },
  { emoji: "⬜", ascii: "[W]", ansi: 252 },
];

/** FNV-1a, so the same session id always gets the same badge. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

export function badge(sessionId: string): { emoji: string; ascii: string; ansi: number } {
  return BADGES[hash(sessionId) % BADGES.length]!;
}

/**
 * Control characters (C0, DEL, C1) would break the escape sequence or the status line; turn them into spaces.
 * Unicode format characters (Cf: zero-width space, bidi controls, ...) are invisible and `\s` does not
 * match them, so drop them outright — except ZWNJ (U+200C) and ZWJ (U+200D), which real text and
 * emoji sequences need, and the tag characters inside a complete emoji tag sequence (subdivision
 * flags such as the England flag). Stray tag characters elsewhere are dropped like any other invisible text.
 */
export function clean(text: string): string {
  return text
    .replace(/(\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F})|\p{Cf}/gu, (ch, flag?: string) =>
      flag ?? (ch === "\u200c" || ch === "\u200d" ? ch : ""),
    )
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function graphemes(text: string): string[] {
  return Array.from(graphemeSegmenter.segment(text), ({ segment }) => segment);
}

export function graphemeCount(text: string): number {
  return graphemes(text).length;
}

/** Cut to `max` grapheme clusters, reserving one for the ellipsis when truncated. */
export function shorten(text: string, max: number): string {
  const chars = graphemes(text);
  return chars.length > max ? chars.slice(0, max - 1).join("") + "…" : text;
}

export const DEFAULT_MIN_CHARS = 6;

// A bare "/" is an unfinished command, not a path, so the name part may be empty.
const SLASH_COMMAND = /^\/[^/\s]*(?:\s|$)/;
const CODE_FENCE_LINE = /^`{3,}\S*$/;
const PASTE_PLACEHOLDER_LINE = /^\[(?:Image|Pasted text) #\d+(?: [^\]]+)?\]$/i;

function isSkippedLine(line: string): boolean {
  return CODE_FENCE_LINE.test(line) || PASTE_PLACEHOLDER_LINE.test(line);
}

/**
 * The part of a prompt worth showing: its first non-empty line that is not a
 * bare code fence or paste/image placeholder, cleaned. Null when the prompt
 * should not replace the current label: slash commands and short replies such
 * as "ok" or "계속".
 */
export function labelFrom(prompt: string, minChars = DEFAULT_MIN_CHARS): string | null {
  const first =
    prompt
      .split(/\r?\n/)
      .map(clean)
      .find((l) => l.length > 0 && !isSkippedLine(l)) ?? "";
  if (!first || SLASH_COMMAND.test(first)) return null;
  if (graphemeCount(first) < minChars) return null;
  return first;
}
