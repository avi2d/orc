import { expect, spyOn, test } from "bun:test"
import { settle } from "../../fixtures/situations/herdr/case-settle"

test("does not accept an initially hidden badge before a delayed refresh reveals it", async () => {
  let clock = 0
  const now = spyOn(Date, "now").mockImplementation(() => clock)
  const sleep = spyOn(Bun, "sleep").mockImplementation(async () => { clock += 120 })
  try {
    const observations = await settle(() => [{ passed: clock < 1_000 }], 11_000)
    expect(observations[0].passed).toBe(false)
    expect(clock).toBeGreaterThanOrEqual(11_000)
  } finally {
    now.mockRestore()
    sleep.mockRestore()
  }
})

test("does not delay an ordinary passing frame or retain a failed reading after recovery", async () => {
  let clock = 0
  const now = spyOn(Date, "now").mockImplementation(() => clock)
  const sleep = spyOn(Bun, "sleep").mockImplementation(async () => { clock += 120 })
  try {
    expect(await settle(() => [{ passed: true }])).toEqual([{ passed: true }])
    expect(clock).toBe(0)
    expect(await settle(() => [{ passed: clock >= 240 }])).toEqual([{ passed: true }])
    expect(clock).toBe(240)
    expect(await settle(() => [{ passed: true }], 11_000)).toEqual([{ passed: true }])
    expect(clock).toBeGreaterThanOrEqual(11_240)
  } finally {
    now.mockRestore()
    sleep.mockRestore()
  }
})
