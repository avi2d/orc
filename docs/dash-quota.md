---
kind: reference
---
# Run the quota panel

The quota panel shows account limits.

## Run the quota tool

To run the live quota panel, run `orc-dash panel quota`.

The panel reads `subquo read --json` on the machine it runs on and paints again every 30 seconds.
Install subquo on the dashboard's PATH and configure its accounts.
The panel runs subquo from that PATH, not the copy installed with Orc's [npm](https://www.npmjs.com) package.
Each account gets its own block, titled with its provider and its account key.
Two [Claude](https://claude.com) accounts share the Claude brand clay, and [Codex](https://github.com/openai/codex) and [OpenCode Go](https://opencode.ai) keep their own colours.
A Claude block uses an Orc account name when exactly one account from `orc quota --json` matches the account key for that row.
If no key matches, the sole Claude row uses the sole Orc account name unless a configured Claude account owns that name.
A provider absent from the snapshot gets no block.
When no provider is set up, the panel shows `no provider is set up in subquo`.
Press `q` or Control C to quit.

The panel reads available Codex and [Claude Code](https://claude.com/product/claude-code) quota from local logs and asks subquo for missing readings.
A reading at least an hour old shows its age instead of a percentage and countdown.
When `CLAUDE_CODE_OAUTH_TOKEN` or `CLAUDE_SECURESTORAGE_CONFIG_DIR` selects a Claude account, the panel cannot tie log readings to it and does not use them.
A fresh Codex rollout suppresses the subquo read for Codex, so another Codex login appears only after that rollout is an hour old.
See [Capture usage as it happens](session-quota/capture.md) for Claude statusline readings.

To print one frame, run `orc-dash panel quota --print`.

### Map account keys

By default, the panel uses each subquo account ID as its account key.
When a provider has one unmapped account, that account takes the key its harness logs under: `default` for Claude and `codex-home` for Codex.
Readings from Claude Code and Codex logs then join that account, and its block is titled with the provider alone.
If a `subquoAccounts` entry gives that key to another account, the unmapped account keeps its subquo account ID.
An OpenCode Go block whose account key is `opencode-go` is titled with the provider alone too.
If `opencode-go` is the only unmapped OpenCode Go account and no mapping claims `default`, its report also carries `default`.
When a [second machine's report](session-quota/compose-two-machines.md) is merged, an account there that carries the same key is the same account, and the windows they share merge.
To use a different key, add an entry to `subquoAccounts` in the dashboard config:

```json
{
  "subquoAccounts": [
    { "provider": "claude", "accountKey": "default", "subquoId": "main" }
  ]
}
```

Each subquo account ID, and each provider and account key pair, may appear once, or the config is refused.
A missing mapped account, an unavailable or stale reading, and a failed subquo command are shown as errors.
Windows that subquo does not return are not shown.

### Show the dispatch accounts

The panel runs `orc quota --json` and shows a block for each account the dispatch quota names, titled `account` and the account's name.
It reads the same accounts, floor and pick the beat reads, as [Reading quota without running the beat](run/backlog-configuration.md#reading-quota-without-running-the-beat) describes.
The account blocks sit after the Claude blocks and before Codex.

An account the quota can read shows one `all models` row with its room left and the time to its reset.
Its header names its standing:

| Header | Meaning |
| --- | --- |
| `next run` | The beat picks this account for the next task. With [dispatch rules](run/dispatch-rules.md), no account shows it |
| `under the 20% floor` | The room is below the quota's `floorPercent`, here 20% |
| none | The beat picks another account first |

When no room is left, the account's row reads `used up`.
An account the quota cannot use reads `unusable`, with the reason `orc quota` gives below the header.
When `orc quota` reports the quota unread, one `accounts` block names the cause, such as `command not installed` or `an account is missing`, with the reason below it.
When `orc` is not on `PATH` or `dispatch.json` is missing, the `accounts` block shows the error.
In a short dashboard the account blocks fold first, into a `+2 more accounts` line.

### Show each Claude account

The panel shows a block for each Claude account named by the config file's `accounts` key, titled `claude` and the account's name.
The config file is `ORC_DASH_CONFIG`, or `orc-dash/config.json` under `XDG_CONFIG_HOME`, which defaults to `~/.config`.
`accounts` maps each name to the absolute path of that account's own Claude config folder:

```json
{ "accounts": { "main": "/home/me/claude-profiles/main", "second": "/home/me/claude-profiles/second" } }
```

A name starts with a letter or digit and holds only letters, digits, `.`, `_` and `-`.
The command refuses two accounts on one folder, and a folder that is not a plain absolute path.
It also refuses `~/.claude`, since every session with no folder of its own shares that login.
An account's block shows the windows the statusline or the bridge read under that folder.
It says `no statusline reading in the last hour` when the last hour holds no reading.
The block never shows a reading taken under another folder, and the panel does not ask subquo about it.

To feed an account's block, give the `settings.json` in that account's folder a statusline that runs the capture writer:

```json
{
  "statusLine": {
    "type": "command",
    "command": "orc-dash-capture claude-statusline",
    "refreshInterval": 30
  }
}
```

Put `orc-dash-capture` on Claude Code's `PATH` as [Install orc-dash](dash.md#install) describes.
If the statusline does not inherit that `PATH`, use the absolute path to the command or its launcher.
To move an existing hook off the old [Bun](https://bun.com) bundle, see [Capture command](session-quota/capture.md#capture-command).
Claude Code started with `CLAUDE_CONFIG_DIR` set to the folder reads that `settings.json` and runs the statusline with the same variable, so each reading names the folder.
The writer prints nothing, so to keep another statusline's text, read stdin once and pipe it to both commands.
