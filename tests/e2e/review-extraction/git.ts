const shaPattern = /^[0-9a-f]{40}$/

export const isSha = (value: unknown): value is string =>
  typeof value === "string" && shaPattern.test(value)

const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")))

export const gitOutput = (repo: string, ...args: Array<string>): string => {
  const result = Bun.spawnSync(["git", "--no-replace-objects", "-C", repo, ...args], {
    env: {
      ...environment,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_DATE: "2000-01-01T00:00:00Z",
      GIT_COMMITTER_DATE: "2000-01-01T00:00:00Z"
    }
  })
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed in ${repo}: ${result.stderr.toString().trim()}`)
  }
  return result.stdout.toString()
}

export const git = (repo: string, ...args: Array<string>): string => gitOutput(repo, ...args).trim()

export const verifyRange = (repo: string, base: string, mergeBase: string, head: string): Array<string> => {
  for (const sha of [base, mergeBase, head]) {
    if (!isSha(sha) || git(repo, "rev-parse", "--verify", sha + "^{commit}") !== sha) {
      throw new Error(`Not a full commit SHA: ${sha}`)
    }
  }
  const actual = git(repo, "merge-base", "--all", base, head)
  if (actual !== mergeBase) {
    throw new Error(`Expected merge-base ${mergeBase} for ${base} and ${head}, got ${actual}`)
  }
  const paths = gitOutput(repo, "diff", "--no-ext-diff", "--name-only", "-z", mergeBase, head).split("\0").filter(Boolean)
  if (paths.length === 0) throw new Error(`Empty diff for ${mergeBase} and ${head}`)
  return paths
}
