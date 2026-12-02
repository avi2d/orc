import { expect, spyOn, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fixtureLab, runInLab, type FixtureLab } from "../../fixtures/situations/herdr/lab"

test("refuses a running default session even if its name and fleet-state record look like a lab", async () => {
  const state = await mkdtemp(join(tmpdir(), "fixture-lab-test-"))
  const helper = join(state, "lab-helper")
  const session = "fm-lab-fixture-123"
  try {
    await writeFile(join(state, session + ".fleet-state.json"), "[]")
    await writeFile(helper, `#!/bin/sh
[ "$*" = "run ${session} session list --json" ] || exit 11
printf '%s\\n' '{"sessions":[{"name":"${session}","default":true,"running":true}]}'
`, { mode: 0o700 })
    expect(await failure(fixtureLab({
      HERDR_LAB_HELPER: helper, HERDR_LAB_SESSION: session, FM_HERDR_LAB_STATE_DIR: state
    }))).toContain("running non-default Herdr lab session")
  } finally {
    await rm(state, { recursive: true, force: true })
  }
})

const failure = (pending: Promise<unknown>): Promise<string | undefined> =>
  pending.then(() => undefined, (error: unknown) => error instanceof Error ? error.message : String(error))

const workspace = JSON.stringify({
  result: { workspace: { workspace_id: "fixture-workspace" }, root_pane: { pane_id: "fixture-pane" } }
})

const fakeLab = (home: string, onClose: () => Promise<void>): FixtureLab => ({
  session: "fm-lab-fixture-123",
  run: async (...args) => {
    if (args[0] === "workspace" && args[1] === "create") return workspace
    if (args[0] === "pane" && args[1] === "run") {
      await writeFile(join(home, "native-started"), "")
      return ""
    }
    if (args[0] === "workspace" && args[1] === "close") {
      await onClose()
      return ""
    }
    throw new Error("Unexpected lab command")
  }
})

const withFrameHome = async (body: (home: string, onExit: (restore: () => void) => void) => Promise<void>): Promise<void> => {
  const home = await mkdtemp(join(tmpdir(), "fixture-frame-test-"))
  const restores: Array<() => void> = []
  try {
    await body(home, (restore) => { restores.push(restore) })
  } finally {
    for (const restore of restores) restore()
    await rm(home, { recursive: true, force: true })
  }
}

for (const receipt of ["ok\n", "The App did not confirm the requested theme and fixture reads."]) {
  test("waits for the frame's " + (receipt === "ok\n" ? "success" : "error") + " instead of cutting capture off at 90 seconds", () => withFrameHome(async (home, onExit) => {
    const now = Date.now()
    let elapsed = 0
    let closedAfterReceipt = false
    const sleep = spyOn(Bun, "sleep").mockImplementation(async () => {
      elapsed += 10_000
      if (elapsed >= 110_000) await writeFile(join(home, "native-result"), receipt)
    })
    onExit(() => sleep.mockRestore())
    const clock = spyOn(Date, "now").mockImplementation(() => now + elapsed)
    onExit(() => clock.mockRestore())
    const lab = fakeLab(home, async () => {
      closedAfterReceipt = await Bun.file(join(home, "native-result")).exists()
    })
    expect(await failure(runInLab(lab, home, ["/fixture/runner"], true))).toBe(receipt === "ok\n" ? undefined : receipt)
    expect(closedAfterReceipt).toBe(true)
  }))
}

test("waits for frame cleanup after cancellation instead of returning while the profile is still in use", () => withFrameHome(async (home, onExit) => {
  let closing = false
  const sleep = spyOn(Bun, "sleep").mockImplementation(async () => {
    if (closing) await writeFile(join(home, "native-result"), "Fixture launch interrupted.")
    else process.emit("SIGINT")
  })
  onExit(() => sleep.mockRestore())
  const lab = fakeLab(home, async () => { closing = true })
  expect(await failure(runInLab(lab, home, ["/fixture/runner"], true))).toBe("Fixture launch interrupted.")
  expect(await Bun.file(join(home, "native-result")).text()).toBe("Fixture launch interrupted.")
}))
