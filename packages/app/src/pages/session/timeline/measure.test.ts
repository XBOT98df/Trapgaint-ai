import { expect, test } from "bun:test"
import { createConnectedMeasure } from "./measure"

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

test("does not measure an element detached before the frame", async () => {
  const element = document.createElement("div")
  document.body.append(element)
  let calls = 0
  const measure = createConnectedMeasure<HTMLDivElement>(() => {
    calls += 1
  })

  measure.schedule(element)
  element.remove()
  await frame()

  expect(calls).toBe(0)
})

test("measures a connected element on the next frame", async () => {
  const element = document.createElement("div")
  document.body.append(element)
  let calls = 0
  const measure = createConnectedMeasure<HTMLDivElement>(() => {
    calls += 1
  })

  measure.schedule(element)
  await frame()

  expect(calls).toBe(1)
  element.remove()
})

test("a burst of size reports inside one frame still measures once, and is not starved", async () => {
  const element = document.createElement("div")
  document.body.append(element)
  let calls = 0
  const measure = createConnectedMeasure<HTMLDivElement>(() => {
    calls += 1
  })

  for (let i = 0; i < 10; i++) measure.schedule(element)
  await frame()

  expect(calls).toBe(1)

  for (let i = 0; i < 10; i++) measure.schedule(element)
  await frame()

  expect(calls).toBe(2)
  element.remove()
})

test("cancel drops a booked read and lets the next one through", async () => {
  const element = document.createElement("div")
  document.body.append(element)
  let calls = 0
  const measure = createConnectedMeasure<HTMLDivElement>(() => {
    calls += 1
  })

  measure.schedule(element)
  measure.cancel()
  await frame()

  expect(calls).toBe(0)

  measure.schedule(element)
  await frame()

  expect(calls).toBe(1)
  element.remove()
})
