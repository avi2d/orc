import { click, clickPoint, contains, equals, inspect, omits, visual, type Check } from "./visual-case"

const row = (index: number, label: string): Check => {
  const top = 114 + index * 28
  return { kind: "text", bounds: [968, top, 1260, top + 26], element: label, expected: label }
}

const defaultDiff = "the delivery review"

export const changesCases = {
  "ORC-69": visual("agents-changes", [
    clickPoint([192, 44], "Agents", contains("runHeader", "fixture-changes"),
      equals("changesFileTotal", "File count", "7 files"),
      equals("changesAddedTotal", "Added lines", "+102"),
      equals("changesDeletedTotal", "Deleted lines", "-33"),
      contains("changesDiff", defaultDiff)),
    inspect(
      row(0, "docs/run"),
      row(1, "delivery-modes.md"),
      row(2, "packages/run/src/features/running-a-task"),
      row(3, "review-loop.ts"),
      row(4, "review-turn.ts"),
      row(5, "review-wait-checkpoint.ts"),
      row(6, "review-wait.ts"),
      row(7, "run-finish.ts"),
      row(8, "tests/e2e"),
      row(9, "orc-review-loop.test.ts")
    ),
    click(["changesFiles", "review-turn.ts"], contains("changesFirstAddedLine", "Read the next review turn"),
      omits("changesDiff", defaultDiff))
  ])
}
