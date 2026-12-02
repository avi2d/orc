import { expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fixtureLab } from "../../fixtures/situations/herdr/lab"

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
    await expect(fixtureLab({
      HERDR_LAB_HELPER: helper, HERDR_LAB_SESSION: session, FM_HERDR_LAB_STATE_DIR: state
    })).rejects.toThrow("running non-default Herdr lab session")
  } finally {
    await rm(state, { recursive: true, force: true })
  }
})
