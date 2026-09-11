/**
 * What an unmeasured timeline row is worth, in pixels.
 *
 * A virtualiser only knows a row's real height once that row has been on screen, so every
 * row the reader has not reached yet is a guess. One flat guess for the whole transcript is
 * fine while the transcript is short — every row is mounted, so nothing is guessed — and
 * gets steadily worse as it grows: a turn gap and a tool card with a diff in it are two
 * orders of magnitude apart, and thousands of rows held at the same number put the total
 * height, the scrollbar and every offset above the viewport a long way out. Scrolling up
 * through that is the part the reader feels. Each row that comes into view corrects itself
 * from the guess to its real height, everything below it shifts by the difference, and the
 * view they were reading moves under them.
 *
 * So the guess is calibrated from the transcript it is guessing about. Rows report their
 * measured height as the reader passes them, and the mean of what a kind of row has actually
 * measured becomes the estimate for the ones still unseen. A session of one-line replies and
 * a session of long diffs converge on their own numbers, with no invented constant beyond the
 * seed used before anything has been measured at all.
 *
 * Buckets are the row's own discriminators — its tag, plus the text/tool split for an
 * assistant part, because those two draw nothing alike. Nothing here holds a row or a DOM
 * node, so it can be tested on its own.
 */

/**
 * Samples above this are recorded at this value.
 *
 * An expanded diff or a long terminal card can be tens of thousands of pixels tall. Letting
 * one of those into the mean would make every unseen row of its kind claim a screenful it
 * almost certainly does not need, which overshoots the total height as badly as the flat
 * guess undershot it. The sample still counts — the bucket should learn that these rows are
 * big — it just cannot count for more than this.
 */
const SAMPLE_CEILING = 2_000

/** Below this a sample is a collapsed or empty row mid-layout, not a height to learn from. */
const SAMPLE_FLOOR = 1

export type RowSizeSample = {
  /** The row's tag, and its kind where one tag draws more than one shape. */
  bucket: string
  size: number
}

export type RowSizeEstimator = {
  /** Take one real measurement into the bucket's running mean. */
  record: (bucket: string, size: number) => void
  /** The best guess for an unmeasured row of this bucket. */
  estimate: (bucket: string | undefined) => number
  /** How many samples a bucket has taken, for tests and diagnostics. */
  samples: (bucket: string) => number
}

/**
 * `seed` is what an unmeasured row is worth before anything of its kind has been measured —
 * the flat guess, which is still the right answer when there is nothing to calibrate from.
 */
export function createRowSizeEstimator(seed: number): RowSizeEstimator {
  /* Mean and count per bucket. Kept as a running mean rather than a list of samples: a long
     session measures every row it scrolls past, several times over while one streams. */
  const means = new Map<string, { mean: number; count: number }>()
  let total = { mean: seed, count: 0 }

  const record = (bucket: string, size: number) => {
    if (!Number.isFinite(size) || size < SAMPLE_FLOOR) return
    const sample = Math.min(size, SAMPLE_CEILING)

    const current = means.get(bucket)
    if (!current) {
      means.set(bucket, { mean: sample, count: 1 })
    } else {
      current.count += 1
      current.mean += (sample - current.mean) / current.count
    }

    /* The all-rows mean carries a bucket nothing has been measured in yet — a transcript of
       long tool output should not guess its first text row at the seed. */
    const count = total.count + 1
    total = { mean: total.mean + (sample - total.mean) / count, count }
  }

  const estimate = (bucket: string | undefined) => {
    const current = bucket === undefined ? undefined : means.get(bucket)
    if (current) return current.mean
    if (total.count > 0) return total.mean
    return seed
  }

  return { record, estimate, samples: (bucket) => means.get(bucket)?.count ?? 0 }
}

/** The bucket a row's measurements go in: its tag, split by kind where the tag draws two shapes. */
export function rowSizeBucket(row: { _tag: string; kind?: string }) {
  return row.kind ? `${row._tag}:${row.kind}` : row._tag
}
