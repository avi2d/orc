import { expect, test } from "bun:test"
import { withFixtureHome } from "../../fixtures/situations/home"
import { buildFixtureApp } from "../../fixtures/situations/herdr/app-build"

test("Settings capture does not leave the fixture on its default Inbox landing", () => withFixtureHome(async (home) => {
  await buildFixtureApp(home, "run-died", "after", "graphite", [], { view: "orc-settings" })
  const layout = await Bun.file(home + "/.config/herdr-app/layouts/orc.json").json()
  expect(layout.children[1].active).toBe("orc-settings")
  expect(layout.children[0].content.props.view).toBe("orc-settings")
}), 20_000)
