import { expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { appKeys } from "../../../packages/herdr-app/src/workspace-shortcuts"

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const floatingEntries = (node: unknown): ReadonlyArray<unknown> => {
  if (!isRecord(node)) return []
  const floating = Array.isArray(node["floating"]) ? node["floating"] : []
  const children = Array.isArray(node["children"]) ? node["children"] : []
  return [...floating, ...children.flatMap(floatingEntries)]
}

test("Orc puts Chat in the page instead of floating a drawer over it", async () => {
  const layout: unknown = JSON.parse(await readFile(join(import.meta.dir, "../../../packages/herdr-app/layouts/orc.json"), "utf8"))
  expect(floatingEntries(layout)).toEqual([])
})

const mods = (node: unknown): ReadonlyArray<string> => {
  if (!isRecord(node)) return []
  const content = isRecord(node["content"]) && typeof node["content"]["mod"] === "string" ? [node["content"]["mod"]] : []
  const header = isRecord(node["header"]) ? mods(node["header"]) : []
  const nested = ["children", "floating"].flatMap((key) => Array.isArray(node[key]) ? node[key].flatMap(mods) : [])
  return [...content, ...header, ...nested]
}

test("the design system layout holds only the gallery, and the orc layout never docks the gallery beside the board", async () => {
  const root = join(import.meta.dir, "../../../packages/herdr-app/layouts")
  const gallery: unknown = JSON.parse(await readFile(join(root, "orc-design-system.json"), "utf8"))
  const orc: unknown = JSON.parse(await readFile(join(root, "orc.json"), "utf8"))
  expect(mods(gallery)).toEqual(["orc-design-system"])
  expect(mods(orc)).not.toContain("orc-design-system")
})

const stackChildren = (node: unknown, stack: string): ReadonlyArray<string> => {
  if (!isRecord(node)) return []
  const children = Array.isArray(node["children"]) ? node["children"] : []
  if (node["id"] === stack) return children.flatMap((entry) => isRecord(entry) && typeof entry["id"] === "string" ? [entry["id"]] : [])
  return children.flatMap((entry) => stackChildren(entry, stack))
}

test("layout shortcuts point to real stack children and Cmd+3 selects Agents rather than Resources", async () => {
  const root = join(import.meta.dir, "../../../packages/herdr-app")
  const layout: unknown = JSON.parse(await readFile(join(root, "layouts/orc.json"), "utf8"))
  const children = stackChildren(layout, "orc-views")
  const section = appKeys["layout:orc"]
  expect(section["cmd-3"]).toEqual({ command: "layout.select", args: { stack: "orc-views", child: "orc-agents" } })
  const selected = Object.values(section).flatMap(binding => typeof binding === "object" ? [binding.args.child] : [])
  expect(selected.filter(child => !children.includes(child))).toEqual([])
})
