import cases from "../../fixtures/review-extraction/history.json"
import { verifyRange } from "./git"

export const historicalCase = (repo: string, id: string) => {
  const change = cases.find((entry) => entry.id === id)
  if (change === undefined) throw new Error(`Unknown historical case: ${id}`)
  const paths = verifyRange(repo, change.base, change.mergeBase, change.head)
  return { ...change, paths }
}

export const showHistory = (repo: string): void => {
  for (const { id } of cases) console.log(JSON.stringify(historicalCase(repo, id)))
}
