import { runKinds } from "../entities/backlog/index"
import { runDeliveries } from "../shared/config/index"
import { sandboxKinds } from "../shared/sandbox/index"
import { accountNames } from "../features/signing-in/index"
import type { HelpEntry } from "./help-format"

const choice = (values: ReadonlyArray<string>): string => "<" + values.join("|") + ">"

export const runHelp: HelpEntry = {
  usage: ["orc run [<task-file>] [--kind " + choice(runKinds) + "] [--delivery " + choice(runDeliveries) + "] [--branch <name>] [--sandbox " + choice(sandboxKinds) + "] [--token-file <path>] [--provider <id>] [--implementer-model <model>] [--fixer-model <model>] [--implementer-thinking <level>] [--fixer-thinking <level>] [--instructions <path>] [--answer <id>=<text>]"],
  summary: "Run one task file in this checkout and end in a PR or a report",
  about: "Runs the task in the clean checkout you are in: Pi writes the change, the checks run, and orc reviews it and opens the PR. Give --branch with no task file to resume a stopped run on that branch.",
  options: [
    { flag: "--kind " + choice(runKinds), meaning: "What the task ends in. ship ends in a PR, scout and task end in a report, and parent runs a parent's final check. Defaults to ship." },
    { flag: "--delivery " + choice(runDeliveries), meaning: "How a ship task reaches its PR. Defaults to orc. direct-PR records a review before opening the PR, and orc rebases, reviews and fixes the findings in up to two rounds by default, set by review.maxFixRounds, before opening the PR without a CI verdict." },
    { flag: "--branch <name>", meaning: "The branch to commit to, or to resume. Defaults to orc/<run-id>." },
    { flag: "--sandbox " + choice(sandboxKinds), meaning: "Where the agent runs. The default is no per-agent sandbox: none runs the agent on the host as you, and the safety boundary is the isolated space around the whole agent system. Queued tasks always run that way. Pass nono to sandbox a run you start by hand." },
    { flag: "--token-file <path>", meaning: "A file holding the provider token the run uses." },
    { flag: "--provider <id>", meaning: "The provider id from config.json the run must use." },
    { flag: "--implementer-model <model>", meaning: "The implementer model, used instead of the one config.json names." },
    { flag: "--fixer-model <model>", meaning: "The fixer model, used instead of the one config.json names." },
    { flag: "--implementer-thinking <level>", meaning: "The implementer thinking level, used instead of the one the agent file names." },
    { flag: "--fixer-thinking <level>", meaning: "The fixer thinking level, used instead of the one the agent file names." },
    { flag: "--instructions <path>", meaning: "A project instructions file handed to Pi." },
    { flag: "--answer <id>=<text>", meaning: "Answer a review question or an ask-user finding by its id, on a resume. Give it once per answer." }
  ],
  examples: [
    "orc run ~/task.md --sandbox none",
    "orc run --branch orc/fix-login --answer question-1=\"keep the old flag\""
  ]
}

export const runsHelp: HelpEntry = {
  usage: ["orc runs [--json [--local [--limit <count> [--after <run-id>]]]]", "orc runs cleanup"],
  summary: "List recent runs with their status and PR",
  about: "Lists the recent runs this home recorded, newest first, with each run's project, branch, status and PR.",
  options: [
    { flag: "--json", meaning: "Print the runs as an orc.runs.v1 JSON document." },
    { flag: "--local", meaning: "With --json, read only this machine's runs." },
    { flag: "--limit <count>", meaning: "With --json --local, read up to <count> recorded runs without queued tasks. The count must be between 1 and 1000." },
    { flag: "--after <run-id>", meaning: "With --limit, read the page after this recorded run." }
  ],
  examples: ["orc runs", "orc runs --json", "orc runs --json --local --limit 20"]
}

export const runsCleanupHelp: HelpEntry = {
  usage: ["orc runs cleanup [--apply]"],
  summary: "Preview or delete finished run history, decided Inbox items, and Orc worktrees",
  about: "Lists what would be deleted from this Orc home. Includes finished and stale running run records and their folders, archived run folders, decided Inbox items, and recorded Orc worktrees and their local runner branches. It keeps what belongs to a task that is not closed in the backlog or whose pull request is not recorded as merged or closed, and keeps a worktree with uncommitted changes or untracked files together with its run records. The preview and --apply refuse while a run, a queue submission, or another cleanup is active in this Orc home, or while a job in the orc pueue group is not done. It leaves open Inbox items, base checkouts, task ID reservations, remote branches, and pueue records alone.",
  options: [{ flag: "--apply", meaning: "Delete the listed records, directories, and local branches. Without this flag, nothing is deleted." }],
  examples: ["orc runs cleanup", "orc runs cleanup --apply"]
}

export const showHelp: HelpEntry = {
  usage: ["orc show <run-id> [--json]"],
  summary: "Show one run step by step",
  about: "Shows one run step by step: each step's agent, session, signals, latest score and evidence. Take the run id from orc runs.",
  options: [{ flag: "--json", meaning: "Print the run as an orc.show.v1 JSON document, which gives each step its id." }],
  examples: ["orc show 20261114-001721-4889ea", "orc show 20261114-001721-4889ea --json"]
}

export const logHelp: HelpEntry = {
  usage: ["orc log <run-id> <step-id>"],
  summary: "Print the output of one step of a run",
  about: "Prints the log one step of a run wrote, such as agent.log for an implement step. Take the step id from orc show <run-id> --json.",
  options: [],
  examples: ["orc log 20261114-001721-4889ea 3"]
}

export const scoreHelp: HelpEntry = {
  usage: ["orc score <run-id> <step> <1 to 5> [<note>]"],
  summary: "Score one step of a run from 1 to 5",
  about: "Records a score from 1 to 5 for one step of a run, with an optional note, and orc show prints the latest score. Name the step as fix#1 for the first fix attempt, or by its id from orc show --json.",
  options: [],
  examples: ["orc score 20261114-001721-4889ea implement 4 \"clean, one stray comment\""]
}

export const refusalsHelp: HelpEntry = {
  usage: ["orc refusals [--json]"],
  summary: "Count the gates and rules past runs kept hitting",
  about: "Counts the runs that hit each gate, and each rule where the failure names a stable rule code.",
  options: [{ flag: "--json", meaning: "Print the counts as an orc.refusals.v1 JSON document." }],
  examples: ["orc refusals"]
}

export const metricsHelp: HelpEntry = {
  usage: ["orc metrics [--json]"],
  summary: "Count each run's failed steps, gate stops, minutes and fix rounds",
  about: "Prints one row per run, newest first: its failed steps, gate stops, minutes from start to end and fix rounds. Gate stops count each failed checks round, each orc review turn that started a fix round or failed, and, for historical runs, each no-mistakes step the run parked at, once per step. A resumed run counts only the steps it ran itself.",
  options: [{ flag: "--json", meaning: "Print the counts as an orc.metrics.v1 JSON document." }],
  examples: ["orc metrics"]
}

export const chatHelp: HelpEntry = {
  usage: ["orc chat [--session <file>]"],
  summary: "Talk to the orchestrator, which adds, holds and answers tasks",
  about: "Starts Pi on the model models.orchestrator names in config.json, with tools that add, hold, edit and answer backlog tasks and merge their PRs. It posts each closed task and event as it lands.",
  options: [{ flag: "--session <file>", meaning: "The Pi session file the chat keeps. A missing file starts a new chat that Pi writes there after its first reply, and an existing one resumes." }],
  examples: ["orc chat", "orc chat --session ~/chats/orc.jsonl"]
}

export const appHelp: HelpEntry = {
  usage: ["orc app install", "orc app settings --json"],
  summary: "Install the Herdr App mods or read their settings",
  about: "Holds the commands for the Herdr App, which shows the backlog, the runs and the machines in tabs.",
  options: [],
  examples: ["orc app install"]
}

export const appInstallHelp: HelpEntry = {
  usage: ["orc app install"],
  summary: "Copy the orc mods and layout into the Herdr App",
  about: "Builds the orc mods from this checkout when it has their sources, and copies them and the layout into ~/.config/herdr-app. Run it again after each orc upgrade.",
  options: [],
  examples: ["orc app install"]
}

export const appSettingsHelp: HelpEntry = {
  usage: ["orc app settings --json", "orc app settings validate <file> < candidate.json"],
  summary: "Read settings or validate a proposed config file without saving",
  about: "Reads the local Orc home and prints settings with credential data and command arguments omitted. Validation reads a proposed config.json, backlog/dispatch.json or backlog/projects.json from stdin. Neither command writes a config file or runs a configured command.",
  options: [],
  examples: ["orc app settings --json", "orc app settings validate config.json < candidate.json"]
}

export const loginHelp: HelpEntry = {
  usage: ["orc login <" + accountNames.join("|") + ">"],
  summary: "Sign one account in through its vendor's own sign-in",
  about: "Makes the account's folder under ~/.orc/accounts if it is missing and runs the vendor's sign-in with its config folder set to it, so orc never reads or copies the credential. claude-main and claude-second sign in through claude auth login with CLAUDE_CONFIG_DIR set, openai through codex login with CODEX_HOME set, and opencode through opencode auth login with XDG_DATA_HOME set, and the API key is pasted into OpenCode's own prompt. For claude-second, Claude opens the sign-in link in a private window of the default browser, so the claude-main browser session is not reused. On a machine with no browser, Claude prints a link and takes back the code the page shows, and orc runs codex login --device-auth, which prints a link and a code.",
  options: [],
  examples: ["orc login claude-main", "orc login claude-second", "orc login openai", "orc login opencode"]
}

export const updateHelp: HelpEntry = {
  usage: ["orc update [--json]"],
  summary: "Install the newest published orc when it is newer than this one",
  about: "Reads the newest version of @avi2dg/orc from the npm registry and installs it only when it is newer than the running orc. An npm global install runs npm install -g in the same npm prefix, and any other install runs bun add -g. A versioned launcher prepares a release before switching its release file: a checkout when run from source, a release archive when compiled. An update.command in config.json overrides the install method. A registry read that fails or takes more than 15 seconds leaves orc as it is.",
  options: [{ flag: "--json", meaning: "Print the result as an orc.update.v1 JSON document." }],
  examples: ["orc update", "orc update --json"]
}
