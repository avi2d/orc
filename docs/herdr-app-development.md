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
The command receives `SCRATCH_APP_BIN`, `SCRATCH_APP_PID`, `SCRATCH_APP_THEME`, and `SCRATCH_APP_OUTPUT`.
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

Open the Orc layout in your test App and select **Design system** in the top bar, or run `"$SCRATCH_APP_BIN" do layout.switch --name orc-design-system`.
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
| `popover` | A surface that floats over the workspace, such as a menu, popover, or dialog. The docked Orc chat drawer is part of the canvas. |
| `accent` | The highlight for a hovered or selected control or row, not a resting pane. |

Use the matching foreground token for each surface.
Orc rails use a Nova divider to separate them from the next pane.
The Settings sidebar uses the `sidebar`, `sidebar-foreground`, and `sidebar-accent` tokens shown in the gallery's Sidebar specimen.
Other Orc rails use `background`.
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
Run `orc app install` to build and install changes from a checkout.
Run `herdr-app check packages/run/dist/herdr-app/mods/<mod>` for each changed mod.
