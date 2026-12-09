import { runDiedExampleId } from "../entities/attention/index"
import { taskKinds } from "../entities/backlog/index"
import { mergeBases } from "../entities/pull-request/index"
import type { BacklogVerb } from "./dispatch-args"
import type { HelpEntry } from "./help-format"

export const quotaHelp: HelpEntry = {
  usage: ["orc quota [--json]"],
  summary: "Show the quota and account pick the beat reads",
  about: "Runs the quota command from dispatch.json and shows its reading without starting tasks. Run it on the machine that runs the beat.",
  options: [{ flag: "--json", meaning: "Print the reading as JSON, with the floor, accounts and pick, or the cause and reason the quota is unread." }],
  examples: ["orc quota", "orc quota --json"]
}

export const backlogHelp: HelpEntry = {
  usage: ["orc backlog [--json]", "orc backlog <subcommand> [<args>]"],
  summary: "See the backlog, and add, hold, answer or close its tasks",
  about: "With no subcommand, prints the new, taken and closed tasks beside the projects and each machine's busy slots. Run it on the machine that runs orc beat. A home that has switched to SQLite reads its tasks from dispatch.sqlite.",
  options: [{ flag: "--json", meaning: "Print the backlog as an orc.backlog.v1 JSON document." }],
  examples: ["orc backlog", "orc backlog add orc ~/task.md"]
}

export const backlogVerbHelp: Record<BacklogVerb, HelpEntry> = {
  migrate: {
    usage: ["orc backlog migrate [--activate] [--json]"],
    summary: "Copy and reconcile a frozen backlog in SQLite",
    about: "Stop all legacy writers before running this command. Without --activate, the command checks the imported records and leaves the legacy backlog in use.",
    options: [
      { flag: "--activate", meaning: "Switch the home to SQLite after reconciliation. The Markdown archive no longer receives updates." },
      { flag: "--json", meaning: "Print the reconciliation report as JSON." }
    ],
    examples: ["orc backlog migrate --json"]
  },
  add: {
    usage: ["orc backlog add <project> <task-file|-> [--kind <" + taskKinds.join("|") + ">] [--internal] [--machine <name>] [--parent <task-id>] [--depends-on <task-id>] [--priority <0-4>]"],
    summary: "Add a task to the backlog",
    about: "Adds a task for a project that projects.json names, and prints its new id, such as orc-9. Give - as the task file to read the task from standard input.",
    options: [
      { flag: "--kind <" + taskKinds.join("|") + ">", meaning: "What the task ends in. Defaults to ship, or to the kind the task file names. A decision is a question for the owner that never runs and takes no --priority or --machine." },
      { flag: "--internal", meaning: "Mark a ship task internal-only." },
      { flag: "--machine <name>", meaning: "Run the task on this machine only." },
      { flag: "--parent <task-id>", meaning: "Add the task as a child of a new parent task." },
      { flag: "--depends-on <task-id>", meaning: "A task this one waits for. Give it once per task." },
      { flag: "--priority <0-4>", meaning: "Order new tasks by this priority, 0 first. One with none goes last." }
    ],
    examples: ["orc backlog add orc ~/task.md --machine linux-box", "orc backlog add orc ~/part.md --parent orc-12 --depends-on orc-13"]
  },
  edit: {
    usage: ["orc backlog edit <task-id> <task-file|->"],
    summary: "Replace the text of a task that has not started",
    about: "Replaces the title and the body of a new or held task and keeps its id, kind, hold, dependencies and parked questions. Give - to read the text from standard input.",
    options: [],
    examples: ["orc backlog edit orc-9 ~/task.md"]
  },
  origin: {
    usage: ["orc backlog origin <task-id> <machine> <run-id>"],
    summary: "Record where a parked task's run lives",
    about: "Records the machine and the run id that a parked task resumes.",
    options: [],
    examples: ["orc backlog origin orc-9 linux-box run-42"]
  },
  close: {
    usage: ["orc backlog close <task-id> <done|failed> [<reason>]", "orc backlog close <task-id> --landed-in <pr-url>"],
    summary: "Close a started task or a parked task whose work landed elsewhere",
    about: "Closes a started task as done or failed. For a parked task, --landed-in records where the work merged and closes the task done without changing its branch. For a decision, failed drops it, and only orc backlog answer closes it done.",
    options: [],
    examples: ["orc backlog close orc-9 failed \"the runner lost the worktree\"", "orc backlog close orc-9 --landed-in https://github.com/example/project/pull/42"]
  },
  stop: {
    usage: ["orc backlog stop <task-id>"],
    summary: "Kill a task's run and close the task stopped",
    about: "Kills the task's run through the machine that started it and closes the task stopped. Run it where the backlog lives.",
    options: [],
    examples: ["orc backlog stop orc-9"]
  },
  retry: {
    usage: ["orc backlog retry <task-id>"],
    summary: "Run a failed or stopped task again",
    about: "Returns a failed or stopped task to the backlog on the machine it ran on, reusing its kept branch when one exists. A failed start keeps its pending answers and any machine pin; without a pin, the beat places it normally.",
    options: [],
    examples: ["orc backlog retry orc-9"]
  },
  drop: {
    usage: ["orc backlog drop <task-id> <reason>"],
    summary: "Drop a new task with a reason",
    about: "Closes a new task as dropped with the reason it never runs. A taken or started task ends with orc backlog stop instead.",
    options: [],
    examples: ["orc backlog drop orc-9 \"duplicate of orc-12\""]
  },
  posted: {
    usage: ["orc backlog posted <task-id|event-key>"],
    summary: "Mark a closed task or an event as posted to the chat",
    about: "Records that the chat posted a closed task or an event, so no later chat posts it again.",
    options: [],
    examples: ["orc backlog posted orc-9"]
  },
  hold: {
    usage: ["orc backlog hold <task-id> --reason <text> [--until <YYYY-MM-DD>] [--question <text>]"],
    summary: "Keep a new task back until you answer it",
    about: "Holds a new task for a decision of yours, so the beat does not start it until you answer with orc backlog answer.",
    options: [
      { flag: "--reason <text>", meaning: "Why the task waits for you. Required." },
      { flag: "--until <YYYY-MM-DD>", meaning: "The date you mean to answer by. A past date releases nothing." },
      { flag: "--question <text>", meaning: "One decision to answer, named question-1 onward. Give it once per question." }
    ],
    examples: ["orc backlog hold orc-9 --reason \"pick the API\" --until 2026-12-01", "orc backlog hold orc-9 --reason \"two calls\" --question \"REST or gRPC?\""]
  },
  answer: {
    usage: ["orc backlog answer <task-id> [--expect <held|parked>] [--generation <n>] <words|question-id=text>", "orc backlog answer <task-id> --replace-parked <revision> <question-id=text>"],
    summary: "Answer a held, parked or decision task",
    about: "Answers a held task, a parked run's question, a run waiting at its gate or a decision. Give question-id=text to answer one open question, or plain words to answer the hold. Answering a decision closes it done, and its question and answer go into the run of each task that depends on it. A word that starts with a dash is read as a flag, so put -- before words that start with one.",
    options: [
      { flag: "--expect <held|parked>", meaning: "Answer only when the task waits in this decision, so a stale answer is refused." },
      { flag: "--generation <n>", meaning: "The hold generation the answer is for. Needed with --expect held." },
      { flag: "--replace-parked <revision>", meaning: "Replace only the parked agent answer with this revision from orc backlog thread --json." }
    ],
    examples: ["orc backlog answer orc-9 use the REST API", "orc backlog answer orc-9 question-1=REST", "orc backlog answer orc-9 -- -1 retry is enough"]
  },
  "send-back": {
    usage: ["orc backlog send-back <task-id> <words>"],
    summary: "Send a closed task's open PR back for another pass",
    about: "Moves a closed task whose PR is still open back to new, parked on its branch orc/<task-id> with your words as the review. The next beat resumes its run on that branch, where the implementer takes the review in the session it worked in, the checks run again, and the push updates the same PR. Run it again before the beat starts the task to add more words, and the run gets them all. Refused when the task is neither closed nor sent back, names no PR, or its PR is merged or closed.",
    options: [],
    examples: ["orc backlog send-back orc-9 rename the flag to --dry-run"]
  },
  note: {
    usage: ["orc backlog note <task-id> <words>"],
    summary: "Leave a note on a task",
    about: "Appends a note to the task's notes file. A note holds nothing and answers nothing, so it never changes when the beat starts the task.",
    options: [],
    examples: ["orc backlog note orc-9 the login page moved to /auth"]
  },
  thread: {
    usage: ["orc backlog thread <task-id> [--json]"],
    summary: "Show a task's conversation in order",
    about: "Prints a task's holds, questions, decisions, answers, deliveries, withdrawals and notes, oldest first. It works on a closed task too.",
    options: [{ flag: "--json", meaning: "Print the thread as an orc.thread.v1 JSON document." }],
    examples: ["orc backlog thread orc-9", "orc backlog thread orc-9 --json"]
  },
  depend: {
    usage: ["orc backlog depend <task-id> --on <task-id>[,<task-id>...]", "orc backlog depend <task-id> --clear"],
    summary: "Change the tasks a new task waits for",
    about: "Replaces the whole list of tasks a new or held task waits for, or empties it with --clear.",
    options: [
      { flag: "--on <task-id>[,<task-id>...]", meaning: "The comma-separated tasks it waits for." },
      { flag: "--clear", meaning: "Wait for no task." }
    ],
    examples: ["orc backlog depend orc-9 --on orc-7,orc-8", "orc backlog depend orc-9 --clear"]
  },
  plan: {
    usage: ["orc backlog plan <task-id> [--drop <task-id>]"],
    summary: "Show a parent task's plan, or drop a child from it",
    about: "Prints a parent task's count, how it was split, and one line per child with its state and what it waits on.",
    options: [{ flag: "--drop <task-id>", meaning: "Remove this new child from the plan." }],
    examples: ["orc backlog plan orc-12", "orc backlog plan orc-12 --drop orc-14"]
  },
  priority: {
    usage: ["orc backlog priority <task-id> <0-4|none>"],
    summary: "Set or clear a new task's priority",
    about: "Sets the priority that orders new tasks in the beat, 0 first and none last, or clears it with none. It refuses a task that is taken, started or closed.",
    options: [],
    examples: ["orc backlog priority orc-9 0", "orc backlog priority orc-9 none"]
  }
}

export const attentionHelp: HelpEntry = {
  usage: ["orc attention [--json]", "orc attention answer <item-id> <words>"],
  summary: "See everything that waits on you or the decider",
  about: "With no subcommand, prints every open item in the attention queue, oldest first, such as review questions, red checks and PRs ready to merge.",
  options: [{ flag: "--json", meaning: "Print the queue as an orc.attention.v1 JSON document." }],
  examples: ["orc attention", "orc attention --json"]
}

export const attentionAnswerHelp: HelpEntry = {
  usage: ["orc attention answer <item-id> <words>"],
  summary: "Answer one item in the attention queue",
  about: "Closes one item with your words. A review question or an overdue wait is answered with orc backlog answer instead.",
  options: [],
  examples: ["orc attention answer " + runDiedExampleId + " restarted it"]
}

export const beatHelp: HelpEntry = {
  usage: ["orc beat [--json]"],
  summary: "Start what can start and close what finished",
  about: "Reads the room on each machine, starts each task that waits on nothing, closes finished runs and relays answers. Checks for Orc updates on dispatch machines at most once an hour. Run it from cron or launchd every few minutes.",
  options: [{ flag: "--json", meaning: "Print the beat as an orc.beat.v1 JSON document." }],
  examples: ["orc beat"]
}

export const mergeHelp: HelpEntry = {
  usage: ["orc merge <task-id> [--basis <" + mergeBases.join("|") + ">] [--no-wait]"],
  summary: "Merge a closed task's PR once its checks are green",
  about: "Merges the PR of a closed task with a squash at the head it checked, and refuses a PR that is not open or not green. When the PR is behind its base and the two sides changed no shared file, merges without updating. When they share a changed file, GitHub caps either file list or GitHub refuses the branch as out of date, runs GitHub's update-branch at the checked head. By default, waits up to 20 minutes for the checks on the new head and merges it once they are green. When update-branch reports a merge conflict, or a check is red on a --no-wait retry or turns red while waiting, merges nothing and sends the task back for a fix as orc backlog send-back does.",
  options: [
    { flag: "--basis <" + mergeBases.join("|") + ">", meaning: "Why the merge is allowed. Defaults to owner-word, and yolo-green needs a project with yolo set." },
    { flag: "--no-wait", meaning: "When behind, return after requesting a branch update without waiting for CI or merging. Run merge again with the same basis once the new head checks are green. Without --no-wait, a later call drops the checks saved before the update and waits for the new head's own checks. The chat uses this option." }
  ],
  examples: ["orc merge orc-9", "orc merge orc-9 --basis yolo-green"]
}
