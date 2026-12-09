import { expect, test } from "bun:test"
import { selectReviewRules } from "@avi2dg/orc-review"

test("path rules omit nonmatching and blank instructions and keep the CLI wording", () => {
  expect(selectReviewRules([
    { path: "*.txt", instructions: "  Match text files\n" },
    { path: "*.ts", instructions: "Do not apply to text files" },
    { path: "*", instructions: " \n " },
    { path: "example.*", instructions: "Also matches" }
  ], ["example.txt"])).toEqual([
    "Rule for *.txt:\nMatch text files",
    "Rule for example.*:\nAlso matches"
  ])
  expect(selectReviewRules([{ path: "*", instructions: "No work" }], [])).toEqual([])
})
