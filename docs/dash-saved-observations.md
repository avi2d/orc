---
kind: reference
---
# Saved dashboard observations

Saved CI and workflow-schedules files supply the sources selected in [Saved CI and workflow schedules](dash-dashboard.md#saved-ci-and-workflow-schedules).

## Observation envelope

Both saved observations contain one JSON object with these fields.

| Field | Value |
| --- | --- |
| `schema` | `"orc.observation.v1"` |
| `kind` | `"ci-runs"` or `"workflow-schedules"` |
| `objectId` | A nonblank identifier |
| `reading` | A known value or a reason the source cannot be read |

A known reading has `status` set to `fresh` or `stale`, `observedAt` as a nonnegative integer Unix timestamp in milliseconds, and `value`.
An unavailable reading has `status` set to `unknown` or `unsupported` and a nonblank `reason`, without `value`.

## CI observation value

The `ci-runs` value has `repos`, `runs`, and `failures` arrays.
Each run names its `repo`, integer `id`, `workflow`, `createdAt`, `updatedAt`, and `status` of `waiting`, `running`, or `done`.
Times in runs are ISO strings.
Optional fields include `displayTitle`, `branch`, `conclusion`, and `jobs` with `startedAt` and optional `endedAt`.
Each failure names its `repo` and a `failure` with either `kind: "unreachable"` and `reason`, or `kind: "invalid"` and `issue`.

`ORC_DASH_ACTIONS_REPO` selects the repository for active runs.
Without it, the active list covers every repository in the snapshot.
A missing repository or a failed repository shows a read error, not an empty queue.

## Workflow-schedules observation value

The `workflow-schedules` value is an array of repository entries.
Each entry names its `repo` and `workflows`.
A known `workflows` object has these fields.

| Field | Value |
| --- | --- |
| `source` | `"checkout"` |
| `checkout` | An absolute local checkout path |
| `sha` | The full lowercase 40-character or 64-character commit hash |
| `workflows` | An array of paths and their active or disabled state |

Each workflow names a unique `path` under `.github/workflows/`, ending in `.yml` or `.yaml`, and `state` of `active` or `disabled`.
File names contain only ASCII letters, digits, underscores, periods, and hyphens.
The reader gets active workflow YAML from the pinned [Git](https://git-scm.com) blob, not from the working tree or inline snapshot text.
It reuses decoded schedules for the same checkout, SHA, and path.
Disabled workflows do not contribute schedules.
An unavailable repository instead has `workflows: { "source": "unknown", "reason": "..." }`.
A repository whose revision or workflow cannot be read shows its error while other repositories keep their schedules.

