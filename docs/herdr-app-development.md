---
kind: how-to
---
# Develop the orc Herdr App mods

Use a scratch App to check a mod without driving your own [Herdr App](https://herdr.dev).

## Start a scratch App on macOS

1. Create an empty scratch home and its App configuration.
   Run `mkdir -p /tmp/scratch-home/.config/herdr-app && echo '{}' > /tmp/scratch-home/.config/herdr-app/keys.json`.
1. Run `HOME=/tmp/scratch-home orc app install`.
1. Run `HOME=/tmp/scratch-home packages/herdr-app/scripts/with-scratch-app.sh <command>`.

The script starts a separate App and quits the App and core it started.
It refuses your login home and an `HC_SESSION` that does not start with `fm-lab-`.
It sets `SCRATCH_APP_BIN` and `SCRATCH_APP_PID` for the command.
Use `"$SCRATCH_APP_BIN" do <command>` to drive the App or `"$SCRATCH_APP_BIN" shot <file.png>` to capture it.

Set `HERDR_APP_BUNDLE` if the App is not at `/Applications/Herdr.app`.
If herdr-core is outside the usual locations, set `HERDR_CORE_DIRS` to its folder.
The script stops if it cannot find herdr-core or its sockets.

## Open a saved Orc situation

Run `bun run fixtures -- list` to see the cases and their default stages.
Opening and capturing both need a running lab session.
[Provision the lab session](#provision-the-lab-session) first.
On macOS, install the native Herdr App and `herdr-core` to open or capture a fixture.
On x86-64 Linux or WSL2, install the [scratch App dependencies](#test-the-scratch-app-on-linux-or-wsl2) to capture a fixture.
Linux cannot open a fixture, only capture it.

Run `bun run fixtures -- open thread-late --theme graphite` to see the answer recorded after the run stopped.
Add `--stage before` to see the same run before the answer.
Quit the fixture App to discard the copy.
After quitting the fixture App, [tear down the lab session](#provision-the-lab-session).

Run `bun run fixtures -- capture thread-late --themes graphite,paper --output <directory>` to save both themes to an existing directory.
If you omit `--output`, the command prints the paths in a new temporary directory.
Each PNG has a JSON file with the case, stage, theme, landing view, viewport, and App and Orc versions.

Add `--landing chat`, `backlog`, `agents`, `inbox`, `resources`, or `settings` to capture a top-level view instead of the case's default.
Use `--landing task` or `--landing run` to open its Thread when the case names a task or run.
Saved situations do not include Chat conversations.

The `resources-*` cases open on Resources and use a mock `subquo read --json` and saved machine readings.
They do not need a live account or machine.
Run `bun run fixtures -- capture resources-quota --stage after --output <directory>` to capture quota near its limit.
Use `list` to find the cases for unreadable accounts, empty reports, offline machines, and failed or pending reads and refreshes.

## Provision the lab session

The Herdr lab helper is [`bin/fm-herdr-lab.sh`](https://github.com/avi2d/firstmate-lean/blob/main/bin/fm-herdr-lab.sh) in the firstmate-lean repository, outside this repository.
Run `fm-herdr-lab.sh --help` for all its commands.

1. Export `HERDR_LAB_HELPER` with the absolute path of your copy of `fm-herdr-lab.sh`.
1. Run `export HERDR_LAB_SESSION="$("$HERDR_LAB_HELPER" name orc-fixture)"` to generate a non-default session name that starts with `fm-lab-`.
1. Run `"$HERDR_LAB_HELPER" provision "$HERDR_LAB_SESSION"`.
   It leaves `<session>.fleet-state.json` in `FM_HERDR_LAB_STATE_DIR`, or in `fm-herdr-lab-<uid>` under `TMPDIR` when that is unset.
   If you set `FM_HERDR_LAB_STATE_DIR`, export the same value for the launcher.
1. Run `"$HERDR_LAB_HELPER" run "$HERDR_LAB_SESSION" session list --json` and confirm that the session is running and non-default.
1. When you are done, run `"$HERDR_LAB_HELPER" teardown "$HERDR_LAB_SESSION"`.

## How the fixture launcher isolates the App

The launcher creates the fixture profile under `TMPDIR`, or under `/tmp` if the App socket path would be too long.
It starts the App and its private `herdr-core` from a pane in the named lab session.
On Linux, the pane runs the scratch launcher with the read-only fixture profile in a Bubblewrap sandbox.
On macOS, if `herdr-core serve` exits cleanly and a different process takes its private socket, the launcher waits for that socket, checks that the process is the fixture `herdr-core`, and stops it when the App quits.
On macOS, the App keeps the login `HOME` for Keychain, with separate Orc, App, and XDG directories.
The launcher copies the macOS App bundle because startup can apply a staged update beside it.
On macOS, the bundle copy and each App control command, such as the layout switch and the screenshot, stop after 30 seconds, or when the capture is cancelled, and the capture fails.
The launcher serves only the reads listed for the case and uses the saved fixture date for Inbox ages.
The `agents-inventory` case also serves its saved run report as its one readable file, and every other file read returns nothing.
It refuses Orc writes, including answers, and never falls back to an installed `orc`.
A Chat case instead keeps the real Chat view and starts a fixture chat process in place of `orc chat`, so it needs no model or host credential.
The process answers one saved prompt, and the launcher forwards only the Chat folder, session file and chat pane calls to the lab.
The `inbox-decision` fixture can save which decisions you opened in its scratch App profile.
The seeds and expected states in `tests/fixtures/situations/` do not depend on Herdr.
The `herdr/` subdirectory maps those cases to App views.

## Test the scratch App on Linux or WSL2

Use an x86-64 Linux checkout with [Bun](https://bun.com) and the Orc dependencies installed.
Install Bubblewrap, Xvfb, `xdpyinfo`, Mesa's lavapipe Vulkan driver, `curl`, `jq`, `file`, and Python 3.
Bubblewrap needs permission to create user, network, IPC, and PID namespaces.
On Windows, run the launcher from WSL2, not PowerShell.

### Capture views

From the checkout root, run:

```sh
packages/herdr-app/scripts/with-scratch-app-linux.sh --output /tmp/orc-captures
```

Choose a new output directory with an existing parent.
By default, the launcher saves Board, Agents, Inbox, and Settings in Graphite and Paper.
Each run downloads and checks the pinned Herdr App and core archives, then installs Orc from the checkout into a fresh home.
The App runs offline on a private Xvfb display.
The launcher exits with an error if the before and after Herdr session-directory or listening-socket inventories differ.
The comparison leaves out other labs' sessions, whose names start with `fm-lab-`, so another lab starting or stopping during the run does not stop it.
It keeps the run's own lab session, so a scratch App that writes into your live Herdr config still stops the run.

To capture the Alerts section in Paper at 960 × 840, run:

```sh
packages/herdr-app/scripts/with-scratch-app-linux.sh \
  --output /tmp/orc-alerts --tab settings --section alerts --theme paper --size 960x840
```

Use `--tab board`, `--tab resources`, `--tab agents`, or `--tab inbox` to capture a single tab.
Use `--fixture tests/fixtures/herdr-checks` to read another fixture and `--selected-task garden-6` to open a Board task.
The launcher copies fixture data and leaves the source untouched.

### Run your own checks

Put the command and its arguments after `--`:

```sh
packages/herdr-app/scripts/with-scratch-app-linux.sh --output /tmp/orc-gallery -- bash -s <<'SH'
"$SCRATCH_APP_BIN" do layout.switch --name orc-design-system
sleep 3
"$SCRATCH_APP_BIN" status
"$SCRATCH_APP_BIN" shot "$SCRATCH_APP_OUTPUT/gallery.png"
SH
```

Command mode starts one App in Graphite.
Pass `--theme paper` to use Paper.
The command receives `SCRATCH_APP_BIN`, `SCRATCH_APP_PID`, `SCRATCH_APP_THEME`, `SCRATCH_APP_OUTPUT`, and `SCRATCH_APP_VERSION`.
Commands run with `TZ=UTC`.
Write captures and other result files directly into `SCRATCH_APP_OUTPUT`.
The launcher copies those files to `--output`.
Commands run inside the same sandbox after the launcher verifies App and core socket ownership.
The sandbox has no access to your checkout or home.
To run a checkout script, pass its contents with `-- bash -s < path/to/check.sh`.
The launcher closes the App when the command finishes and returns the command's failure status if it fails.
Command mode has a 600-second sandbox limit, including installation and App startup inside the sandbox.
Use `--timeout SECONDS` or set `SCRATCH_APP_TIMEOUT` to choose a whole number from 1 to 1800 seconds.
The flag overrides the environment variable.
Fixed captures keep their 120-second limit and ignore the command timeout setting.
If the limit is hit, the launcher reports the timeout, copies completed output files, and exits with an error.

## Run the native cases

Install `xdotool`, `xclip`, Pillow for system Python 3, Tesseract with English data, and Fontconfig in addition to the Linux scratch App dependencies.
Set `HERDR_LAB_HELPER` to the absolute path of `fm-herdr-lab.sh`, as [Provision the lab session](#provision-the-lab-session) describes.
The lab helper records every running Herdr session that is not a lab session and checks them after teardown, so at least one must be running.
On a machine with no other session, run `bash tests/e2e/herdr-app/start-fleet.sh` first, as CI does.
Run the proof script without provisioning a session first:

```sh
bash tests/e2e/herdr-app/prove-case.sh /tmp/orc-native-evidence
```

The script provisions and tears down its own lab session.
It downloads the pinned App and core archives once.
It runs Graphite and Paper on separate private Xvfb displays and prints the build, capture, and case times.
The script runs ORC-1 outside CI and every automated case in CI.
ORC-1 starts with the saved `thread-late` fixture and never calls a model.
It clicks Agents, selects the stopped run, opens Thread, and expands the answer.
It reads the App screenshots to check the answer heading, the question inside it, and the absence of a delivery claim.
A case that needs more than one fixture state starts the App again for each state, and the steps stay numbered across the starts.

The script writes outlined screenshots for each step in Graphite and Paper, plus `result.json`, in a subdirectory named for each case.
It checks that the case runner fails when asked to find the question before the answer is expanded.
Run `bun run fixtures cases` to list the automated Qase case IDs.

### Control App reads

Each case marks every App read the fixture holds no reply for, and a run with such a read ends as `unknown-read`, not `passed`.
The case output keeps those reads in `fixture-unknown-reads--<theme>.json`.
When a case ends as `unknown-read`, Qase marks its last step failed and names those reads there.
These situations control planned reads:

- `backlog-read`, `backlog-refresh`, `backlog-missing`, and `backlog-task-removed` control `orc backlog --json`, which also feeds the Agents and Inbox views.
- `agents-read`, `agents-refresh` and `agents-missing` control `orc runs --json --local`.
- `inbox-read`, `inbox-refresh` and `inbox-missing` control `orc attention --json`.
- `settings-read`, `settings-refresh` and `settings-missing` control `orc app settings --json`.
- `resources-missing` controls both `orc-dash report subscription-overview` and `orc-dash report machine-overview`.

A controlled read can stay pending, fail with a known reason, fail to start, give the saved reply, or give a reply defined by the plan.
`backlog-task-removed` gives the saved backlog in phase 0 and an empty backlog in phase 1.
All controlled reads share one phase file, and a case step sets it to a numbered phase.
Each read gives the answer its plan holds for that phase, so a refresh can fail after a good read and succeed again.
Use `bun run fixtures case <case-id> --output <new-directory>` with a provisioned lab session to run another case on its own.
The [CI `herdr-app` job](https://github.com/avi2d/orc/actions/workflows/ci.yml) runs all automated cases and saves the captures in its `artifacts-*` artifact, even if a case fails.

### Check and report in Qase

Qase holds the test cases and their step text.
The repository holds the automation, fixtures, and saved replies.
Give the Qase token only to the command that calls Qase.
Do not export it in the shell that runs the App.

To publish, run this command with `QASE_TESTOPS_API_TOKEN` set for the process:

```sh
QASE_TESTOPS_PROJECT=ORC bun --no-env-file tests/e2e/herdr-app/publish-qase.ts \
  /tmp/orc-native-evidence/ORC-1 "$(git rev-parse HEAD)"
```

Before it publishes, the command checks that each case exists in Qase and that its step count matches the automation.
If either check fails, it makes no writes to Qase.
The command sends each case's elapsed time in milliseconds and checks that Qase saved it.
After it publishes, the command prints the new Qase run URL.
Each step result shows which action and checks ran, what the App displayed, and the outlined screenshots for both themes.
Publishing completes the run before changing any case metadata.
Only [GitHub Actions](https://github.com/features/actions) pushes to `refs/heads/main` mark verified passed cases as automated.
Pull requests, pushes to other refs, and local proof leave case metadata unchanged.
If an automation mark fails or Qase drops it, the command warns in the job log without failing the completed report.

### Publish in CI

#### When it runs and how to retry

The separate `qase` workflow starts after a `ci` attempt completes unless CI was cancelled.
It reads the `herdr-app` artifact even if the case fails.
Publication cannot change the Orc `checks` result, and successful publication cannot hide a failed product check.
To retry publication without running Orc, rerun the `qase` workflow, not `ci`.
The publisher and case catalogue come from `main`, so pull-request code never receives the Qase token.
Publisher changes are proven in CI only after merge.
The Qase token is available only to the step that checks the case and publishes the result.
A run without the token, such as a pull request from a fork, skips publishing and says so in the job summary.

#### Which evidence is published

Each publication creates one Qase run for all automated cases.
The title names the source CI run and attempt, so publication retries of the same attempt share a title.
If `herdr-app` was skipped or started before the source CI attempt, the workflow publishes nothing.
Rerunning failed CI jobs without `herdr-app` creates no second Qase run.
If `herdr-app` ran without producing evidence or left only diagnostics, the `qase` workflow fails and publishes nothing instead of using older evidence.
The workflow stops without publishing when an artifact lookup or download fails, or when an attempt has more than one `herdr-app` job.
An attachment upload times out after 180 seconds and retries up to three times, with waits of 1, 2 and 4 seconds.
The command stops with an error after 20 minutes in total, and the error names the step it was on.

#### Where to see the result

Successful publication posts a `qase` commit status on the source commit that links to the completed Qase run.
Publication never posts a failing status, so a failed publication posts no `qase` status.
A failed publication still shows as a failed `qase / publish` check on the latest commit of the default branch, because [GitHub](https://github.com) files a `workflow_run` workflow against that commit.
For a push to `main`, that commit is usually the source commit.
Skipped publication leaves any existing status unchanged.
You can also open the Qase run from the `publish` job summary in the `qase` workflow.

## Read Settings data

Run `orc app settings --json` to read the local Orc home.
The `orc.app.settings.v1` document reports each file as read, missing, unreadable, or invalid.
Projects can also be blocked when the dispatch file cannot be read or validated.
The document exposes provider and account types, model identifiers, and setting values, but not credentials, credential references, command arguments, or raw parser errors.
A model identifier outside the display format appears as hidden, not unset.
Defaulted values use `{value, source}`, with `source` set to `file` or `default`.
This covers review rounds, heavy limits and custom-command counts, machine pinning, quota floors, project delivery, automatic merge, and upstream counts.
Other optional fields use null or presence summaries to distinguish unset values.
`dispatch.value.machines` lists machines by [configured priority](run/backlog-configuration.md#machine-priority-slots-and-load), with `priority: null` when unset.
The list breaks priority ties by order in `dispatch.json`, including ties between machines without a priority.
The list shows slot limits, not live slot counts.
Each wait includes a task title when Orc can read the task file.
Recognized waits get an explanation for a project priority floor, an account selection failure, or unavailable credentials.
The account selection explanation does not say whether the accounts ran out of quota.
Orc does not return the raw wait reason because it can include command output.
Orc keeps the `category` field for older clients, but the App uses the explanation instead.

## Validate a Settings candidate

To validate a full candidate without saving it, run `orc app settings validate config.json < candidate.json`.
Use `backlog/dispatch.json` or `backlog/projects.json` in place of `config.json` to validate either beat file.
The `orc.app.settings.validation.v1` document reports valid, invalid, unreadable input, or a blocked dependency.
A dispatch candidate that breaks currently valid projects is invalid and names `backlog/projects.json` in `breaks`.
Projects that are already invalid block dispatch validation.
File reads follow symlinks to regular files and refuse special files.
Both commands exit successfully when they can report a result, including invalid input.
Neither command executes configured commands or writes files.

## Recapture the Board screenshots

Run `packages/herdr-app/scripts/capture-board.sh tests/fixtures/herdr-board <output-png>`.
Add `orc-resources`, `orc-agents`, or `orc-inbox` as a third argument to capture another tab.
To show a selected Board task, pass `orc-board` and its task ID, such as `garden-6`.

The script copies the fixture into the scratch home and reads Orc data from there.
A file under `replies/` in the fixture stands in for one Orc command, named by its arguments joined with `_`.
Every other command runs the installed Orc.

### Save a Linux check

Run the capture script from the checkout without setting a scratch home.
Write the PNG to a scratch path, not to `docs/images/`.

```sh
packages/herdr-app/scripts/capture-board.sh tests/fixtures/herdr-inbox /tmp/orc-inbox.png orc-inbox
```

The script runs the Linux launcher in Graphite and copies the PNG to your path.
It keeps the launcher's logs and fleet inventories in a temporary directory, which the launcher prints as `Output files and logs`.

### Refresh the published PNGs on macOS

The PNGs in `docs/images/` are captured on macOS.
Install the layout in a scratch home before running either command.

- For Inbox, run `packages/herdr-app/scripts/capture-board.sh tests/fixtures/herdr-inbox docs/images/herdr-inbox.png orc-inbox`.
- For Checks, run `packages/herdr-app/scripts/capture-board.sh tests/fixtures/herdr-checks docs/images/herdr-agents-checks.png orc-agents`.

## Check the design system gallery

Open **Settings** in the Orc layout and select **Design system**, or run `"$SCRATCH_APP_BIN" do layout.switch --name orc-design-system`.
The gallery fills the App as its own `orc-design-system` layout.
It reads host theme values and uses sample data for all actions.
To return, select **Back to Orc**, press Escape, or run `"$SCRATCH_APP_BIN" do layout.switch --name orc`.

Search in **Examples** by component name or variant ID.
Each component page shows all its variants.

1. Open **Buttons**.
   In `button.32.primary.enabled`, press the button and check for a receipt.
   On the same page, check that `button.32.primary.disabled` produces no receipt.
1. Open **Input with button** and edit `field-with-button.ready`.
   Press Enter and check that the receipt contains the new text.
   Open another component and come back to check that your edit is still there.
   Use **Reset example** to restore the starting answer and clear the receipt for this variant only.
1. In **Run list**, find `rows.grouped`.
   Fold the first group and check that its run hides while the other group still scrolls.
1. In **Project selector**, open the menu in `select-trigger.24`.
   Check that Escape closes the menu before it leaves the gallery.
1. Compare `thread.delivered` in **Thread entries** and `linked-text.wrapped` in **Links** at **480 px preview** and **320 px preview**.
   The sample link should show its destination in the gallery without opening a browser.
1. Capture **Colours** and the examples in the active theme, then with **Graphite** and **Paper** selected.
   Those choices preview Orc colours only.
   Use test App instances that already use each theme for [Check control states](#check-control-states).

Use the story ID, theme name, and preview width in each capture's filename.

## Choose a Nova surface

Use the same surface role in Paper and Graphite.
The light and dark values come from [shadcn Nova](https://ui.shadcn.com/docs/theming) in `packages/herdr-app/src/nova-tokens.ts`.

| Token | Where to use it |
| --- | --- |
| `background` | The workspace canvas, including the toolbar, board lanes, docked panes, rails, and gallery page. Use Nova dividers to separate adjacent regions. |
| `card` | A bordered group of related content on the canvas, such as a task, turn, alert, or gallery specimen. |
| `muted` | A quiet inset within a surface, such as tool output, an avatar fallback, or a progress track. |
| `popover` | A surface that floats over the workspace, such as a menu, popover, or dialog. |
| `accent` | The highlight for a hovered or selected control or row, not a resting pane. |

Use the matching foreground token for each surface.
Orc rails use a Nova divider to separate them from the next pane.
The Settings sidebar and other Orc rails use `background`.
Use status colours for status marks and diff lines, not for the canvas or its panes.

## Check the shadcn components

Open **Project selector** in the gallery and choose the select example that shows an open list.
Check that its list is open, press Escape, and check that the list closes before the gallery does.
Repeat on the **Popover**, **Dropdown menu**, **Tooltip**, **Alert dialog**, **Sheet** and **Drawer** pages, using **Reset example** to reopen each.

## Check the thread entries

In the gallery's **Thread entries** page, scroll through the plain activity, waiting hold, open question, failed reply, delivered answer, and withdrawn question.
Check that each entry shows its own content and that no entry shows another entry's text.
Choose option B in the open question.
Check that the pictured option draws, with a filename fallback when there is no image, and that only this variant shows the choice receipt.

## Check control states

In the design system gallery, use the pointer and Tab to check **Tabs**, **Inputs**, and **Buttons** on Graphite and Paper.
Use test App instances that already use each theme rather than gallery colour previews.
A hovered or keyboard-focused tab should not become selected until you activate it.
After activation, the filled surface should stay selected when focus and the pointer move away.
The tab should have no dash under the label.
An input should show a different border on hover and keep its focus ring when the pointer moves away.
An enabled button should show a change on mouse-down, act once on release, and also act once with Enter or Space.
Disabled controls should not take Tab focus or act.
Repeat in the Orc top bar, the Agents Runs search and Thread tabs, and the Board task panel with a sample reply.
Check that the Board and Thread keep their layout.

## Check project and card colours

In the gallery, compare **Project selector**, **Cards**, **Key labels**, and **Radio marks** on Graphite and Paper.
Open the project menu and check the label, count, and selected row before and during hover.
Check that moving the pointer over the menu highlights only its own rows and not the Runs or gallery rows beneath it, and that a click outside closes the menu without folding a run group.
Check that the key labels stay legible and that only a checked radio has a dot.
Repeat with each theme active rather than just using its preview.
Compare the project selector in Runs and the cards, key labels, and radio marks in Inbox.

## Change the mods

The TypeScript mods are in `packages/herdr-app/mods/`.
After an App update, run `bun scripts/copy-app-types.ts <App version>` in `packages/herdr-app` to refresh the App types.
In `packages/herdr-app/tsconfig.json`, update `include` and `paths` to point to the new declarations.
Run `orc app install` to build and install changes from a checkout.
Run `herdr-app check packages/run/dist/herdr-app/mods/<mod>` for each changed mod.
