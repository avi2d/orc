import { expect, test } from "bun:test"
import { mkdir, mkdtemp, readdir, realpath, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { withFixtureHome } from "../../fixtures/situations/home"
import { fitsNativeSockets } from "../../fixtures/situations/herdr/native"

const withRoot = async (use: (root: string) => Promise<void>): Promise<void> => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "fixture-home-test-"))
  try {
    await use(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test("seeds under a TMPDIR inside the XDG cache home instead of refusing it as live data", () => withRoot(async (root) => {
  const cache = join(root, "cache")
  const scratch = join(cache, "tmp")
  await mkdir(scratch, { recursive: true })
  const host = { TMPDIR: scratch, XDG_CACHE_HOME: cache, ORC_HOME: join(root, "orc"), HERDR_APP_HOME: join(root, "app") }
  const made = await withFixtureHome(async (home) => {
    expect((await stat(home)).isDirectory()).toBe(true)
    return home
  }, host)
  expect(made.startsWith(scratch + "/")).toBe(true)
  expect(await readdir(scratch)).toEqual([])
}))

test("moves the fixture App home to the system temp directory instead of refusing a TMPDIR too long for its socket", () => withRoot(async (root) => {
  const scratch = join(root, "t".repeat(80))
  await mkdir(scratch)
  const host = { TMPDIR: scratch, ORC_HOME: join(root, "orc"), HERDR_APP_HOME: join(root, "app") }
  const made = await withFixtureHome(async (home) => home, host, fitsNativeSockets)
  expect(made.startsWith(await realpath("/tmp") + "/")).toBe(true)
  expect(Buffer.byteLength(join(made, ".config/herdr-app/herdr-app.sock"))).toBeLessThanOrEqual(103)
  expect(await readdir(scratch)).toEqual([])
}))

test("refuses a TMPDIR inside a live Orc or App home before making a fixture home there", () => withRoot(async (root) => {
  const config = join(root, "config")
  for (const [live, host] of [
    [join(root, "orc"), { ORC_HOME: join(root, "orc"), HERDR_APP_HOME: join(root, "app") }],
    [join(root, "app"), { ORC_HOME: join(root, "orc"), HERDR_APP_HOME: join(root, "app") }],
    [join(config, "herdr-app"), { ORC_HOME: join(root, "orc"), XDG_CONFIG_HOME: config }]
  ] as const) {
    const scratch = join(live, "tmp")
    await mkdir(scratch, { recursive: true })
    let used = false
    const refusal = await withFixtureHome(async () => { used = true }, { ...host, TMPDIR: scratch }).then(() => "made", (error: unknown) => String(error))
    expect(refusal).toContain("inside the live Orc or App home")
    expect(used).toBe(false)
    expect(await readdir(scratch)).toEqual([])
  }
}))
