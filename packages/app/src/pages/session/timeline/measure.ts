/** A row is measured a frame after its content reports back, so the read happens once
 *  the browser has laid the new content out. Streamed output reports several times a
 *  frame, and cancelling the pending read on each report starved it — the row kept its
 *  stale height while output poured in, then jumped. The first report of a frame books
 *  the read and the rest ride along, so a growing row is measured every frame it grows. */
export function createConnectedMeasure<T extends HTMLElement>(measure: (element: T) => void) {
  let frame: number | undefined

  return {
    schedule(element: T) {
      if (frame !== undefined) return
      frame = requestAnimationFrame(() => {
        frame = undefined
        if (element.isConnected) measure(element)
      })
    },
    cancel() {
      if (frame === undefined) return
      cancelAnimationFrame(frame)
      frame = undefined
    },
  }
}
