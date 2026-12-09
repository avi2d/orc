import { Effect, type FileSystem, type Path } from "effect"
import type { ChildProcessSpawner } from "effect/process"
import { BacklogError, rewriteClosed, taskPr, type MergeRecord, type TaskFileError } from "../../entities/backlog/index"
import type { ConfigError } from "../../shared/config/index"
import type { ChangedFile, MergeBasis, PullRequestView } from "../../entities/pull-request/index"
import type { RunnerError } from "../../shared/process/index"
import { greenChecks } from "../../entities/pull-request/index"
import { clearPendingUpdate, readPendingUpdate, savePendingUpdate, type PendingUpdate } from "./pending-update"

export type MergeRequirements = FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner

export type SendBackForFix = (words: string) => Effect.Effect<string, BacklogError | ConfigError | TaskFileError, MergeRequirements>

export interface MergeState {
  readonly writeStage: (url: string, stage: MergeRecord | null) => Effect.Effect<void, BacklogError | TaskFileError, MergeRequirements>
  readonly readPending: Effect.Effect<PendingUpdate | null, ConfigError | BacklogError, MergeRequirements>
  readonly savePending: (pending: PendingUpdate) => Effect.Effect<void, BacklogError, MergeRequirements>
  readonly clearPending: Effect.Effect<void, BacklogError, MergeRequirements>
}

export type RepositoryWrite =
  | { readonly kind: "confirmed" }
  | { readonly kind: "behind" | "conflicted" | "moved" | "unconfirmed"; readonly detail: string }

export interface MergeRepository {
  readonly changedFiles: (url: string, view: PullRequestView) => Effect.Effect<ReadonlyArray<ChangedFile>, BacklogError | RunnerError, MergeRequirements>
  readonly write: (operation: "update-branch" | "merge", url: string, view: PullRequestView) =>
    Effect.Effect<RepositoryWrite, RunnerError, MergeRequirements>
}

export interface Landing {
  readonly state: MergeState
  readonly repository: MergeRepository
  readonly id: string
  readonly url: string
  readonly basis: MergeBasis
  readonly sendBack: SendBackForFix
  readonly progress: (message: string) => Effect.Effect<void>
}

export interface Approved {
  readonly head: string
  readonly green: ReadonlyArray<string>
}

export const approvedAt = (view: PullRequestView): Approved => ({ head: view.headRefOid, green: greenChecks(view) })

export const legacyMergeState = (root: string, id: string): MergeState => ({
  writeStage: (url, merge) => rewriteClosed<void>(root, id, (record) => {
    if (taskPr(record) !== url) {
      return Effect.fail(new BacklogError({ detail: id + " changed while orc merge was running" }))
    }
    if (merge === null && record.merge === undefined) {
      return Effect.succeed({ kind: "keep", result: undefined })
    }
    const { merge: _earlier, ...rest } = record
    return Effect.succeed({ kind: "write", record: merge === null ? rest : { ...rest, merge }, result: undefined })
  }),
  readPending: readPendingUpdate(root, id),
  savePending: (pending) => savePendingUpdate(root, id, pending),
  clearPending: clearPendingUpdate(root, id)
})

export const writeMergeRecord = (landing: Landing, merge: MergeRecord | null): Effect.Effect<void, never, MergeRequirements> =>
  landing.state.writeStage(landing.url, merge).pipe(
    Effect.catch((error) => landing.progress("orc merge could not record its stage in " + landing.id + ": " + ("file" in error ? error.file + ": " : "") + error.detail))
  )

export const recordStage = (landing: Landing, approved: Approved, stage: MergeRecord["stage"], detail?: string): Effect.Effect<void, never, MergeRequirements> =>
  writeMergeRecord(landing, { basis: landing.basis, ...approved, stage, ...(detail === undefined ? {} : { detail }) })
