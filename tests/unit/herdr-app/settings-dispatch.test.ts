import { expect, test } from "bun:test"
import { parseSettings } from "../../../packages/herdr-app/src/settings-data"
import { documents, find, nodes, press, spawned } from "./gpui-fakes"

const command = "orc app settings --json"
const home = "/scratch/orc"
const dispatchPath = home + "/backlog/dispatch.json"
const document = {
  schema: "orc.app.settings.v1",
  home,
  config: { path: home + "/config.json", status: "missing" },
  projects: { path: home + "/backlog/projects.json", status: "missing" },
  waits: { path: home + "/backlog/waits.json", status: "missing" },
  relatedFiles: { ownerRules: home + "/orchestrator.md", personalAgentOverrides: home + "/agents", checkoutAgentOverrides: ".orc/agents" }
}

const machines = [
  { name: "first-box", priority: 1, slots: 1, loadLimit: 2.5, pinnedOnly: { value: true, source: "file" } },
  { name: "second-box", priority: 2, slots: 2, loadLimit: null, pinnedOnly: { value: false, source: "default" } },
  { name: "third-box", priority: 2, slots: 4, loadLimit: null, pinnedOnly: { value: false, source: "default" } },
  { name: "fourth-box", priority: null, slots: 0, loadLimit: null, pinnedOnly: { value: false, source: "file" } }
]
const dispatch = { status: "read", path: dispatchPath, value: { machines } }

const shown = (element: object | string): string =>
  typeof element === "string" ? element : (nodes.get(element)?.kids ?? []).map(shown).join(" ")

test("Dispatch shows configured rows in CLI order without predicting live placement", async () => {
  const { default: OrcSettings } = await import("../../../packages/herdr-app/mods/orc-settings/main")
  const view = new OrcSettings()
  documents.set(command, { ...document, dispatch })
  try {
    const before = spawned.length
    press(view, "settings-refresh")
    await spawned[before]
    press(view, "nav-Dispatch")

    const pane = find(view.render(), "settings-Dispatch")
    expect(pane?.kids.map(shown).join(" ")).toBe([
      "Dispatch",
      "first-box Priority 1 1 slot Load limit 2.5 Pinned or parked here",
      "second-box Priority 2 2 slots",
      "third-box Priority 2 4 slots",
      "fourth-box No priority 0 slots"
    ].join(" "))
  } finally {
    documents.delete(command)
  }
})

test("Dispatch does not invent a rank for a machine from an older Orc", () => {
  const legacyMachine = { name: "old-box", slots: 2, loadLimit: null, pinnedOnly: { value: false, source: "default" } }
  const older = { ...dispatch, value: { machines: [legacyMachine] } }
  expect(parseSettings(JSON.stringify({ ...document, dispatch: older }))?.dispatch).toEqual({
    status: "read",
    path: dispatchPath,
    value: [{ name: "old-box", slots: 2, priority: null, loadLimit: null, pinnedOnly: false }]
  })
})

test("Dispatch refuses fractional ranks and string pin settings instead of showing them as valid", () => {
  const primary = machines[0]
  for (const machine of [{ ...primary, priority: 1.5 }, { ...primary, pinnedOnly: { value: "false", source: "file" } }]) {
    const invalid = { ...dispatch, value: { machines: [machine] } }
    expect(parseSettings(JSON.stringify({ ...document, dispatch: invalid }))).toBeNull()
  }
})
