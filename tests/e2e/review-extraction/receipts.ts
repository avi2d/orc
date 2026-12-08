import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import receipts from "../../fixtures/review-extraction/receipts.json"
import { git, gitOutput, verifyRange } from "./git"

type ReceiptCase = typeof receipts.cases[number]

const fixtureCommit = (repo: string, source: string, subject: string): void => {
  writeFileSync(join(repo, receipts.file), source)
  git(repo, "add", "--", receipts.file)
  git(repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false",
    "-c", "core.hooksPath=/dev/null", "commit", "--quiet", "--message", subject)
}

const probeReceipt = (repo: string, expectedClean: boolean, report: (line: string) => void): void => {
  for (const example of receipts.examples) {
    const result = Bun.spawnSync([process.execPath, join(repo, receipts.file), ...example.args])
    const observed = result.stdout.toString()
    if (result.exitCode !== 0 || (observed === example.stdout) !== expectedClean) {
      throw new Error(`Receipt for ${example.args.join(" ")}: expected ${JSON.stringify(example.stdout)}, got ${JSON.stringify(observed)} (exit ${result.exitCode})`)
    }
    report(JSON.stringify({ args: example.args, expected: example.stdout, observed }))
  }
}

export const receiptRange = (repo: string, change: ReceiptCase): {
  id: string
  mode: string
  base: string
  mergeBase: string
  head: string
} => {
  const base = git(repo, "rev-parse", "--verify", "refs/heads/main")
  const head = git(repo, "rev-parse", "--verify", "refs/heads/" + change.id)
  if (gitOutput(repo, "show", `${base}:${receipts.file}`) !== receipts.base
    || gitOutput(repo, "show", `${head}:${receipts.file}`) !== change.change) {
    throw new Error(`${change.id}: Git trees do not match the receipt fixture`)
  }
  const paths = verifyRange(repo, base, base, head)
  if (paths.length !== 1 || paths[0] !== receipts.file) throw new Error(`${change.id}: unexpected files in diff`)
  return { id: change.id, mode: change.mode, base, mergeBase: base, head }
}

export const prepareReceipts = (repo: string, report = console.log): void => {
  mkdirSync(repo)
  git(repo, "init", "--quiet", "--initial-branch=main", "--template=", "--object-format=sha1")
  git(repo, "config", "core.autocrlf", "false")
  fixtureCommit(repo, receipts.base, "Multiply unit price by quantity and print cents")
  probeReceipt(repo, true, report)
  for (const change of receipts.cases) {
    git(repo, "switch", "--quiet", "--create", change.id, "main")
    fixtureCommit(repo, change.change, change.id)
    report(JSON.stringify(receiptRange(repo, change)))
    probeReceipt(repo, change.defect === null, report)
  }
  git(repo, "switch", "--quiet", "main")
}
