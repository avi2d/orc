import { arrow, bullets, card, svg, tall, text, zone, type Drawing, type Part } from "./kit"

const title = "Checks and review: the two gates a code change passes"

const desc =
  "Orc runs the project's checks after Pi commits. If a check fails, a fixer repairs it and the checks run again. If checks pass, Orc reviews the branch. The default delivery can fix findings and review again. Direct PR records one review without fixing findings. Orc opens a pull request, and the beat reads its checks."

const branch: Part = { title: "The branch", text: "Pi's commits, in the run's copy of the project.", href: "run" }
const gate: Part = { title: "The checks", text: "The commands the project names in `.no-mistakes.yaml`." }
const fixer: Part = { title: "A fixer", text: "A second Pi gets the failing output and repairs it. Then the checks run again." }
const failed: Part = { title: "The run fails", text: "A check is still red after 3 fixes. No pull request opens.", cls: "card-end" }

const review: Part = { title: "Orc reviews the branch", text: "A Pi reviewer reads the task and the branch diff." }
const findings: Part = {
  title: "What Orc does with findings",
  ...bullets(["`orc`: can fix findings and review again", "`direct-PR`: records findings without fixing them", "`ask-user`: lists the finding in the pull request"])
}
const deliver: Part = { title: "Orc delivers", text: "It pushes the branch and opens or reuses a pull request. The beat reads its checks." }

const modes: readonly Part[] = [
  { title: "`orc`", text: "The default. A failed review or fix stops the run before delivery." },
  { title: "`direct-PR`", text: "A failed review does not stop the run from opening the pull request." }
]
const pullRequest: Part = { title: "A pull request", text: "A checked change and its review result.", cls: "card-ok", href: "merge" }

const wide = (): Drawing => {
  const body = [
    zone(8, 8, 290, 530, "Gate 1: the project's checks"),
    zone(318, 8, 390, 530, "Gate 2: the review"),
    zone(728, 8, 224, 530, "A ship task, by the project's mode"),
    card(18, 42, 270, 80, branch),
    card(18, 150, 270, 80, gate),
    card(18, 282, 270, 96, fixer),
    card(18, 404, 270, 78, failed),
    arrow([[153, 122], [153, 148]], "work"),
    arrow([[100, 230], [100, 280]], "aside"),
    text(92, 260, "red", "", "end"),
    arrow([[206, 280], [206, 232]], "aside"),
    text(214, 260, "again"),
    arrow([[153, 378], [153, 402]], "aside"),
    card(328, 42, 350, 78, review),
    card(328, 144, 350, 122, findings),
    card(328, 304, 350, 92, deliver),
    arrow([[288, 190], [303, 190], [303, 76], [326, 76]], "work"),
    text(298, 140, "green", "", "end"),
    arrow([[503, 120], [503, 142]], "work"),
    arrow([[503, 266], [503, 302]], "work"),
    ...modes.map((mode, index) => card(738, 42 + index * 120, 204, 112, mode)),
    card(738, 304, 204, 92, pullRequest),
    arrow([[678, 350], [736, 350]], "work")
  ]
  return svg("checks", 960, 546, title, desc, body)
}

export const checks = (): readonly Drawing[] => [
  wide(),
  tall("checks", title, desc, [
    { label: "Gate 1: the project's checks", rows: [branch, { arrow: "work" }, gate, { arrow: "aside", note: "red" }, fixer, { arrow: "aside", note: "red after 3 fixes" }, failed] },
    { label: "Gate 2: the review", rows: [review, { arrow: "work" }, findings, { arrow: "work" }, deliver, { arrow: "work" }, pullRequest] },
    { label: "A ship task, by the project's mode", rows: modes }
  ])
]
