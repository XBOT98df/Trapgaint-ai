// A group's default open state is a decision taken once, when the run first has
// calls to show, not a live reading of them. Re-deriving it on every update meant
// a call joining the run — a terminal landing among a group of reads, an edit
// settling into a deletion-only diff — flipped the whole stack open or shut under
// the reader with no click behind it, taking the card they had just expanded with
// it. The latch holds the first answer the run was able to give.
export function createGroupOpenLatch() {
  let decided: boolean | undefined
  return (count: number, defaultOpen: boolean | undefined) => {
    if (decided === undefined && count > 0 && defaultOpen !== undefined) decided = defaultOpen
    return decided
  }
}
