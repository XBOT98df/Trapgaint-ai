import { DiffLineAnnotation, FileContents, FileDiffOptions, type SelectedLineRange } from "@pierre/diffs"
import { ComponentProps } from "solid-js"
import { lineCommentStyles } from "../components/line-comment-styles"

export type DiffProps<T = {}> = FileDiffOptions<T> & {
  before: FileContents
  after: FileContents
  annotations?: DiffLineAnnotation<T>[]
  selectedLines?: SelectedLineRange | null
  commentedLines?: SelectedLineRange[]
  onLineNumberSelectionEnd?: (selection: SelectedLineRange | null) => void
  onRendered?: () => void
  class?: string
  classList?: ComponentProps<"div">["classList"]
}

const unsafeCSS = `
:host {
  --diffs-bg: var(--trapgaint-diffs-bg, light-dark(#ffffff, var(--color-background-stronger, #101010)));
  --diffs-fg: var(--v2-text-text-base, light-dark(#24292f, #fafafa));

  /* Pierre renders code in a shadow root, so the page-level palette cannot reach it directly.
     Provide high-contrast, theme-aware syntax tokens for both light and dark themes at the viewer boundary.
     Light mode uses deep, highly readable GitHub/One-Light-inspired tones with 6:1+ contrast on green/red diff lines.
     Dark mode preserves the vivid Monokai palette. */
  --syntax-comment: light-dark(#6e7781, #75715e);
  --syntax-regexp: light-dark(#0a3069, #e6db74);
  --syntax-string: light-dark(#0a3069, #e6db74);
  --syntax-keyword: light-dark(#cf222e, #f92672);
  --syntax-primitive: light-dark(#0550ae, #66d9ef);
  --syntax-operator: light-dark(#24292f, #f8f8f2);
  --syntax-variable: light-dark(#24292f, #f8f8f2);
  --syntax-parameter: light-dark(#953800, #fd971f);
  --syntax-property: light-dark(#116329, #a6e22e);
  --syntax-function: light-dark(#8250df, #a6e22e);
  --syntax-type: light-dark(#953800, #66d9ef);
  --syntax-declaration: light-dark(#0550ae, #a6e22e);
  --syntax-constant: light-dark(#0550ae, #ae81ff);
  --syntax-punctuation: light-dark(#57606a, #f8f8f2);
  --syntax-object: light-dark(#116329, #66d9ef);
  --syntax-success: light-dark(#116329, #a6e22e);
  --syntax-warning: light-dark(#953800, #fd971f);
  --syntax-critical: light-dark(#cf222e, #f92672);
  --syntax-info: light-dark(#0550ae, #66d9ef);
  --syntax-unknown: light-dark(#24292f, #f8f8f2);
}

:host([data-color-scheme="light"]) {
  --diffs-bg: var(--trapgaint-diffs-bg, #ffffff);
  --diffs-fg: var(--v2-text-text-base, #24292f);
  --syntax-comment: #6e7781;
  --syntax-regexp: #0a3069;
  --syntax-string: #0a3069;
  --syntax-keyword: #cf222e;
  --syntax-primitive: #0550ae;
  --syntax-operator: #24292f;
  --syntax-variable: #24292f;
  --syntax-parameter: #953800;
  --syntax-property: #116329;
  --syntax-function: #8250df;
  --syntax-type: #953800;
  --syntax-declaration: #0550ae;
  --syntax-constant: #0550ae;
  --syntax-punctuation: #57606a;
  --syntax-object: #116329;
  --syntax-success: #116329;
  --syntax-warning: #953800;
  --syntax-critical: #cf222e;
  --syntax-info: #0550ae;
  --syntax-unknown: #24292f;
}

:host([data-color-scheme="dark"]) {
  --diffs-bg: var(--trapgaint-diffs-bg, var(--color-background-stronger, #101010));
  --diffs-fg: var(--v2-text-text-base, #fafafa);
  --syntax-comment: #75715e;
  --syntax-regexp: #e6db74;
  --syntax-string: #e6db74;
  --syntax-keyword: #f92672;
  --syntax-primitive: #66d9ef;
  --syntax-operator: #f8f8f2;
  --syntax-variable: #f8f8f2;
  --syntax-parameter: #fd971f;
  --syntax-property: #a6e22e;
  --syntax-function: #a6e22e;
  --syntax-type: #66d9ef;
  --syntax-declaration: #a6e22e;
  --syntax-constant: #ae81ff;
  --syntax-punctuation: #f8f8f2;
  --syntax-object: #66d9ef;
  --syntax-success: #a6e22e;
  --syntax-warning: #fd971f;
  --syntax-critical: #f92672;
  --syntax-info: #66d9ef;
  --syntax-unknown: #f8f8f2;
}

[data-diff],
[data-file] {
  /* Saturated high-contrast diff palette:
     Addition: deep dark emerald green line background in dark mode / clean pale mint in light mode.
     Deletion: deep dark crimson red line background in dark mode / clean pale blush in light mode. */
  --diffs-bg-deletion-override: light-dark(rgb(255, 235, 233), rgb(62, 1, 0));
  --diffs-bg-deletion-number-override: var(--diffs-bg-deletion-override);
  --diffs-bg-addition-override: light-dark(rgb(230, 255, 235), rgb(3, 40, 0));
  --diffs-bg-addition-number-override: var(--diffs-bg-addition-override);

  /* The bright markers and line numbers: vivid saturated red and green */
  --trapgaint-diff-addition-mark: light-dark(rgb(26, 127, 55), rgb(79, 201, 80));
  --trapgaint-diff-deletion-mark: light-dark(rgb(209, 36, 47), rgb(221, 90, 91));

  /* Word-diff emphasis blocks that mark the run inside the line that actually moved */
  --diffs-bg-addition-emphasis-override: light-dark(rgb(172, 238, 187), rgb(10, 74, 5));
  --diffs-bg-deletion-emphasis-override: light-dark(rgb(255, 193, 192), rgb(92, 2, 0));

  /* Soft traces for selected lines */
  --trapgaint-diff-addition-mark-soft: light-dark(rgb(26 127 55 / 0.25), rgb(79 201 80 / 0.25));
  --trapgaint-diff-deletion-mark-soft: light-dark(rgb(209 36 47 / 0.25), rgb(221 90 91 / 0.25));

  /* Line numbers take the same bright marker colors for high contrast */
  --diffs-fg-number-addition-override: var(--trapgaint-diff-addition-mark);
  --diffs-fg-number-deletion-override: var(--trapgaint-diff-deletion-mark);
  --diffs-selection-base: var(--v2-background-bg-accent);
  --diffs-selection-number-fg: var(--v2-text-text-accent);
  --diffs-comment-bg: rgb(from var(--v2-background-bg-accent) r g b / 0.06);
  /* Use explicit alpha instead of color-mix(..., transparent) to avoid Safari's non-premultiplied interpolation bugs. */
  --diffs-bg-selection: var(--diffs-bg-selection-override, rgb(from var(--diffs-selection-base) r g b / 0.2));
  --diffs-bg-selection-number: var(--diffs-bg-selection-number-override, var(--diffs-bg-selection));
  --diffs-bg-selection-text: rgb(from var(--diffs-selection-base) r g b / 0.2);
}

:host([data-color-scheme="light"]) [data-diff],
:host([data-color-scheme="light"]) [data-file] {
  --diffs-bg-deletion-override: rgb(255, 235, 233);
  --diffs-bg-deletion-number-override: rgb(255, 235, 233);
  --diffs-bg-addition-override: rgb(230, 255, 235);
  --diffs-bg-addition-number-override: rgb(230, 255, 235);
  --trapgaint-diff-addition-mark: rgb(26, 127, 55);
  --trapgaint-diff-deletion-mark: rgb(209, 36, 47);
  --diffs-bg-addition-emphasis-override: rgb(172, 238, 187);
  --diffs-bg-deletion-emphasis-override: rgb(255, 193, 192);
  --trapgaint-diff-addition-mark-soft: rgb(26 127 55 / 0.25);
  --trapgaint-diff-deletion-mark-soft: rgb(209 36 47 / 0.25);
}

:host([data-color-scheme="dark"]) [data-diff],
:host([data-color-scheme="dark"]) [data-file] {
  --diffs-bg-deletion-override: rgb(62, 1, 0);
  --diffs-bg-deletion-number-override: rgb(62, 1, 0);
  --diffs-bg-addition-override: rgb(3, 40, 0);
  --diffs-bg-addition-number-override: rgb(3, 40, 0);
  --trapgaint-diff-addition-mark: rgb(79, 201, 80);
  --trapgaint-diff-deletion-mark: rgb(221, 90, 91);
  --diffs-bg-addition-emphasis-override: rgb(10, 74, 5);
  --diffs-bg-deletion-emphasis-override: rgb(92, 2, 0);
  --trapgaint-diff-addition-mark-soft: rgb(79 201 80 / 0.25);
  --trapgaint-diff-deletion-mark-soft: rgb(221 90 91 / 0.25);
}

[data-diff] ::selection,
[data-file] ::selection {
  background-color: var(--diffs-bg-selection-text);
}

/* The +/- marker is the one place the change colour appears as ink rather than as a
   block, and it sits a character away from the line number, so it takes the same value.
   Pierre's own marker colour is a brighter mint and a brighter red, which beside these
   read as two different greens and two different reds on the same line. */
[data-indicators='classic'] [data-line][data-line-type='change-addition']::before,
[data-indicators='classic'] [data-no-newline][data-line-type='change-addition']::before {
  color: var(--trapgaint-diff-addition-mark);
}

[data-indicators='classic'] [data-line][data-line-type='change-deletion']::before,
[data-indicators='classic'] [data-no-newline][data-line-type='change-deletion']::before {
  color: var(--trapgaint-diff-deletion-mark);
}

/* A changed line lands at its own colour, undiluted: 0% of the card mixed in, because
   the values above are already the finished colour rather than a tint. Pierre's own
   weights are 12% light / 20% dark, and its hover pair pulls a shade more colour in on
   top of that; everything in here is injected into its 'unsafe' layer, which is declared
   last, so these win over both regardless of how specific Pierre's selectors are. A
   hovered line still lifts, by the separate 9%-toward-white mix Pierre applies after
   this one.

   Only changed lines are pinned to full strength. Merge-conflict rows run through the
   same two properties with a different mix target, and the rule below leaves them on the
   weights they already had. */
[data-background]
  :is([data-line], [data-no-newline], [data-column-number], [data-gutter-buffer]):is(
    [data-line-type='change-addition'],
    [data-line-type='change-deletion']
  ) {
  --mix-light: 0%;
  --mix-dark: 0%;
}

[data-background] [data-line],
[data-background] [data-no-newline],
[data-background] [data-column-number],
[data-background] [data-gutter-buffer] {
  --mix-light: 80%;
  --mix-dark: 65%;
}

[data-diff-type='split'] [data-additions],
[data-diff-type='split'] [data-additions] [data-gutter],
[data-diff-type='split'] [data-deletions],
[data-diff-type='split'] [data-deletions] [data-content] {
  border-left: 0;
  border-right: 0;
}

[data-content-buffer] {
  background-image: none;
  background-color: var(--diffs-bg-context-gutter);
}

::highlight(trapgaint-find) {
  background-color: rgb(from var(--surface-warning-base) r g b / 0.35);
}

::highlight(trapgaint-find-current) {
  background-color: rgb(from var(--surface-warning-strong) r g b / 0.55);
}

[data-diff] [data-line][data-comment-selected]:not([data-selected-line]) {
  box-shadow: inset 0 0 0 9999px var(--diffs-bg-selection);
}

[data-file] [data-line][data-comment-selected]:not([data-selected-line]) {
  box-shadow: inset 0 0 0 9999px var(--diffs-bg-selection);
}

[data-diff] [data-column-number][data-comment-selected]:not([data-selected-line]) {
  box-shadow: inset 0 0 0 9999px var(--diffs-bg-selection-number);
  color: var(--diffs-selection-number-fg);
}

[data-file] [data-column-number][data-comment-selected]:not([data-selected-line]) {
  box-shadow: inset 0 0 0 9999px var(--diffs-bg-selection-number);
  color: var(--diffs-selection-number-fg);
}

[data-diff] [data-line-annotation],
[data-diff] [data-gutter-buffer='annotation'],
[data-file] [data-line-annotation],
[data-file] [data-gutter-buffer='annotation'] {
  --diffs-annotation-bg: var(--diffs-comment-bg);
  --diffs-computed-decoration-bg: var(--diffs-comment-bg);
  --diffs-computed-diff-line-bg: var(--diffs-comment-bg);
  --diffs-computed-selected-line-bg: var(--diffs-comment-bg);
  --diffs-line-bg: var(--diffs-comment-bg);
  background-color: var(--diffs-comment-bg);
}

[data-diff] [data-line][data-selected-line] {
  background-color: var(--diffs-bg-selection);
}

[data-file] [data-line][data-selected-line] {
  background-color: var(--diffs-bg-selection);
}

[data-diff] [data-column-number][data-selected-line] {
  background-color: var(--diffs-bg-selection-number);
  color: var(--diffs-selection-number-fg);
}

[data-file] [data-column-number][data-selected-line] {
  background-color: var(--diffs-bg-selection-number);
  color: var(--diffs-selection-number-fg);
}

[data-diff] [data-column-number][data-line-type='context'][data-selected-line],
[data-diff] [data-column-number][data-line-type='context-expanded'][data-selected-line],
[data-diff] [data-column-number][data-line-type='change-addition'][data-selected-line],
[data-diff] [data-column-number][data-line-type='change-deletion'][data-selected-line] {
  color: var(--diffs-selection-number-fg);
}

@media (pointer: fine) {
  [data-gutter-utility-slot] {
    opacity: 0;
    pointer-events: none;
  }

  [data-column-number][data-hovered] [data-gutter-utility-slot],
  [data-gutter-utility-slot]:focus-within {
    opacity: 1;
    pointer-events: auto;
  }
}

/* The word-level blocks are opaque, so on a selected line they would punch straight
   through the selection tint and the line would stop reading as selected. Drop both to a
   trace of the same colour while the selection is up — enough to still say which run
   moved, transparent enough to let the tint through. Both sides get the same treatment:
   the pair is close enough in weight now that softening only deletions would show. */
[data-diff] [data-line][data-line-type='change-addition'][data-selected-line] {
  --diffs-bg-addition-emphasis: var(--trapgaint-diff-addition-mark-soft);
}

[data-diff] [data-line][data-line-type='change-deletion'][data-selected-line] {
  --diffs-bg-deletion-emphasis: var(--trapgaint-diff-deletion-mark-soft);
}

[data-diff-header],
[data-diff],
[data-file] {
  [data-separator] {
    height: 24px;
  }
  [data-column-number] {
    cursor: default !important;
  }

  &[data-interactive-line-numbers] [data-column-number] {
    cursor: default !important;
  }

  &[data-interactive-lines] [data-line] {
    cursor: auto !important;
  }
  [data-code] {
    overflow-x: auto !important;
    overflow-y: clip !important;
  }
}

${lineCommentStyles}

`

export const TOKENIZE_MAX_LINE_LENGTH = 100_000

export function createDefaultOptions<T>(style: FileDiffOptions<T>["diffStyle"]) {
  return {
    theme: "TrapGaint",
    themeType: "system",
    disableLineNumbers: false,
    overflow: "wrap",
    diffStyle: style ?? "unified",
    diffIndicators: "classic",
    lineHoverHighlight: "both",
    disableBackground: false,
    expansionLineCount: 20,
    hunkSeparators: "line-info-basic",
    // Both styles get the word-level emphasis: in unified it is the only thing that
    // tells you which part of a rewritten line actually moved. `file.tsx` drops it
    // again for files past its size cutoff.
    lineDiffType: "word-alt",
    maxLineDiffLength: 1000,
    // Generated source often contains long declarations or serialized values. Pierre's
    // default stops tokenizing a line at 1,000 characters; keep highlighting up to its
    // existing whole-file safety limit instead of leaving the rest of a Write preview plain.
    tokenizeMaxLineLength: TOKENIZE_MAX_LINE_LENGTH,
    disableFileHeader: true,
    unsafeCSS,
  } as const
}

/* One row of code, in px. 13px text in a 24px line box left the diff airier than the
   editors and review tools it is read next to; 20px is the density Claude Code's diff
   and GitHub's both use. The virtualizers measure rows in JS, so they read this rather
   than carrying their own copy of the number. */
export const DIFF_LINE_HEIGHT = 20

export const styleVariables = {
  "--diffs-font-family": "var(--font-family-code)",
  "--diffs-font-size": "var(--font-size-small)",
  "--diffs-line-height": `${DIFF_LINE_HEIGHT}px`,
  "--diffs-tab-size": 2,
  "--diffs-font-features": "var(--font-family-code--font-feature-settings)",
  "--diffs-header-font-family": "var(--font-family-sans)",
  "--diffs-gap-block": 0,
  "--diffs-gap-style": 0,
  "--diffs-min-number-column-width": "3ch",
}
