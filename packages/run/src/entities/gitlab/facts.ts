import { type ProposalV1, proposalMergeability } from "../../shared/dispatch-contract/index"
import type { ProposalDetail } from "./api"

type Proposal = typeof ProposalV1.Type

const checkState = (status: string | undefined): Proposal["checkState"] => {
  switch (status) {
    case "success": return "SUCCESS"
    case "failed":
    case "canceled": return "FAILURE"
    case "created":
    case "manual":
    case "scheduled": return "EXPECTED"
    case "pending":
    case "preparing":
    case "waiting_for_resource":
    case "running": return "PENDING"
    case undefined:
    default: return null
  }
}

const mergeability = (status: string): Proposal["mergeable"] => {
  switch (status) {
    case "mergeable": return { status: "yes", reason: "ready" }
    case "conflict": return { status: "no", reason: "conflicts" }
    case "not_approved":
    case "requested_changes": return { status: "no", reason: "approval" }
    case "ci_must_pass":
    case "ci_still_running": return { status: "no", reason: "checks" }
    case "draft_status": return { status: "no", reason: "draft" }
    case "blocked_status":
    case "commits_status":
    case "discussions_not_resolved":
    case "external_status_checks":
    case "jira_association_missing":
    case "locked_lfs_files":
    case "locked_paths":
    case "merge_request_blocked":
    case "merge_time":
    case "need_rebase":
    case "security_policy_violations":
    case "status_checks_must_pass":
    case "title_regex": return { status: "no", reason: "restricted" }
    default: return { status: "unknown", reason: "unknown" }
  }
}

export const proposalFact = (mr: typeof ProposalDetail.Type): Proposal => {
  const state = mr.state === "opened" ? "open" : mr.state
  return {
    state, headSha: mr.sha, targetBranch: mr.target_branch, draft: mr.draft,
    checkState: checkState(mr.head_pipeline?.sha === mr.sha ? mr.head_pipeline.status : undefined),
    mergeable: proposalMergeability(state, mr.draft, mergeability(mr.detailed_merge_status))
  }
}
