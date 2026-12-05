import { expect, test } from "bun:test"
import { join } from "node:path"
import { buildFixtureApp } from "../../fixtures/situations/herdr/app-build"
import { withFixtureHome } from "../../fixtures/situations/home"
import { type resourceCases, type Stage } from "../../fixtures/situations/manifest"
import { cxWithoutRefresh, sharedValues, shown, spawned } from "../../unit/herdr-app/gpui-fakes"

type AppMod = typeof import("../../../packages/herdr-app/mods/orc-resources/main")

interface Frame {
  readonly scene: keyof typeof resourceCases
  readonly stage: Stage
  readonly rejects: string
  readonly shows: ReadonlyArray<string>
  readonly hides?: ReadonlyArray<string>
  readonly pending?: true
}

const coldRead = ["Reading orc-dash report subscription-overview", "Reading orc-dash report machine-overview"]
const machineHeader = "Machine Cores Load Memory Disk Orc runs"
const noMachines = "No machines in the resource report"
const commandErrors = ["orc-dash report subscription-overview exited 1", "orc-dash report machine-overview exited 1"]
const frames: ReadonlyArray<Frame> = [
  { scene: "resources-quota", stage: "before", rejects: "turning quota left into quota used or projecting a runout below pace",
    shows: ["claude session 20% 3h 10m", "opencode-go month 40% 3d 0h", "local 10 4.06 8 / 16 GiB 370 / 460 GiB 2"],
    hides: ["3h 10m now", "3h 10m 0h"] },
  { scene: "resources-quota", stage: "after", rejects: "rounding near-limit quota up to exhausted or hiding its runout",
    shows: ["claude session 95% 3h 10m 0h 5m"] },
  { scene: "resources-account", stage: "before", rejects: "showing an exhausted window as unknown or dropping its reset",
    shows: ["claude session 100% 3h 10m now"] },
  { scene: "resources-account", stage: "after", rejects: "inventing zero readings for unauthenticated or unknown accounts",
    shows: ["claude", "subquo reads main unavailable: auth_required", "codex", "subquo has no usable windows for codex",
      "opencode-go", "the quota report holds no window for it"], hides: ["%"] },
  { scene: "resources-machines", stage: "before", rejects: "dropping offline machines, partial readings, or their warnings",
    shows: ["build-box: ssh exited 1: machine is offline", "local 10 12.50 8 / 16 GiB — 2", "build-box — — — — —",
      "local disk: disk usage was not returned", "build-box: machine is offline"], hides: [noMachines] },
  { scene: "resources-machines", stage: "after", rejects: "showing bare table headers for an empty machine report",
    shows: ["No accounts in the quota report", noMachines], hides: [machineHeader, "local", "build-box", "%"] },
  { scene: "resources-read", stage: "before", rejects: "turning pending first reads into empty or failed reports",
    shows: coldRead, hides: ["exited", "No accounts"], pending: true },
  { scene: "resources-read", stage: "after", rejects: "leaving a failed first read in its loading state",
    shows: commandErrors, hides: coldRead },
  { scene: "resources-refresh", stage: "before", rejects: "blanking cached rows during a pending refresh",
    shows: ["Refreshing…", "claude session 20% 3h 10m", "local 10 4.06"], hides: coldRead, pending: true },
  { scene: "resources-refresh", stage: "after", rejects: "replacing cached rows with a refresh error",
    shows: ["Refresh failed:", ...commandErrors, "claude session 20% 3h 10m", "local 10 4.06"], hides: coldRead },
  { scene: "resources-report", stage: "before", rejects: "showing failed sources as empty healthy results",
    shows: ["orc-dash read no quota:", "No subscription source answered.", "orc-dash read no resources:", "No machine source answered."],
    hides: ["No accounts in the quota report", noMachines] },
  { scene: "resources-peer", stage: "before", rejects: "dropping a peer window exactly at the five-minute freshness limit",
    shows: ["peer-codex peer-hour 35% 1h 0m"], hides: ["build-box: quota reading is stale"] },
  { scene: "resources-peer", stage: "after", rejects: "retaining a peer window beyond the five-minute freshness limit",
    shows: ["build-box: quota reading is stale"], hides: ["peer-codex", "peer-hour"] },
  { scene: "resources-report", stage: "after", rejects: "showing invalid report documents as valid empty results",
    shows: ["orc-dash report subscription-overview printed a document this view cannot read",
      "orc-dash report machine-overview printed a document this view cannot read"],
    hides: ["No accounts in the quota report", noMachines, machineHeader] }
]

for (const frame of frames) {
  test(`${frame.scene} ${frame.stage} rejects ${frame.rejects}`, () => withFixtureHome(async (home) => {
    await buildFixtureApp(home, frame.scene, frame.stage, "graphite", [])
    const appHome = join(home, ".config/herdr-app")
    const profile: unknown = await Bun.file(join(appHome, "shared.json")).json()
    if (typeof profile !== "object" || profile === null) throw new Error("Expected a fixture profile")
    const saved = new Map(sharedValues)
    const start = spawned.length
    try {
      sharedValues.clear()
      for (const [key, value] of Object.entries(profile)) sharedValues.set(key, value)
      const { default: OrcResources }: AppMod = await import(join(appHome, "mods/orc-resources/main.js"))
      const view = new OrcResources()
      view.init(undefined, cxWithoutRefresh)
      expect(spawned.length - start).toBe(2)
      if (!frame.pending) await Promise.all(spawned.slice(start))
      const text = shown(view.render())
      for (const content of frame.shows) expect(text).toContain(content)
      for (const content of frame.hides ?? []) expect(text).not.toContain(content)
    } finally {
      spawned.length = start
      sharedValues.clear()
      for (const [key, value] of saved) sharedValues.set(key, value)
    }
  }), 20_000)
}
