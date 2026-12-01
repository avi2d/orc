---
kind: reference
---
# Configuring providers
Orc ships with no provider and no model, so a run needs `config.json` in `$ORC_HOME`, default `~/.orc/config.json`.
It names each provider orc may run and, under `models`, the implementer, fixer, orchestrator, planner and decider models.
This example names opencode-go through a [Pi](https://pi.dev) login, anthropic through a token file and claude-bridge through its Pi package:

```json
{
  "providers": [
    { "id": "opencode-go", "credential": "pi-login", "nono": { "upstream": "https://opencode.ai/zen/go/v1" } },
    { "id": "anthropic", "credential": "token-file", "tokenFile": { "env": "ANTHROPIC_TOKEN_FILE" } },
    {
      "id": "claude-bridge",
      "credential": "package",
      "packages": ["git:github.com/avi2d/pi-claude-bridge@v0.9.3+avi2d.8"],
      "env": { "CLAUDE_CONFIG_DIR": "/Users/me/claude-profiles/main" }
    }
  ],
  "models": {
    "implementer": "claude-bridge/claude-opus-5-5",
    "fixer": "claude-bridge/claude-opus-5-5",
    "orchestrator": "claude-bridge/claude-sonnet-5-5",
    "planner": "claude-bridge/claude-sonnet-5-5",
    "decider": "claude-bridge/claude-haiku-5-5"
  }
}
```

`models.planner` names the model `orc backlog add` asks to split a request over budget, through your own Pi with no tools, as [Splitting at intake](task-kinds.md#splitting-at-intake) shows, and without it orc splits nothing.

[Dispatch rules](dispatch-rules.md) can pick different agent models for each backlog task.

## Reviewers
The optional `reviewers` map gives each change two reviews, as [Two reviews](delivery-modes.md#two-reviews) describes.
Each key names the model that wrote the change, and the `default` entry serves every writer the map does not name:

```json
{
  "reviewers": {
    "claude-bridge/claude-opus-5-5": {
      "otherFamily": ["opencode-go/kimi-k2", "opencode-go/glm-5"],
      "sameFamily": ["claude-bridge/claude-sonnet-5-5", "author"]
    },
    "default": {
      "otherFamily": ["claude-bridge/claude-opus-5-5"],
      "sameFamily": ["author"]
    }
  }
}
```

- `otherFamily` lists the models for review 1, from a family other than the writer's.
- `sameFamily` lists the models for review 2, from the writer's own family.
- `author` names the model that wrote the change, which reviews in a new session of its own.

Each name is `<provider>/<model>` in lowercase letters, digits, dots and dashes.
Orc refuses a map without `default`, an empty list, a name twice in one list and a key other than `otherFamily` and `sameFamily`.
A model whose provider `providers` does not list counts as switched off, so orc skips it.
Orc refuses a `reviewers` list in the shape before the map, since it names no review 2, and the error names the map shape.
The JSON schema of the map ships in the package as `schemas/reviewers.schema.json`.

## Provider credentials

Each provider names its Pi provider `id`, the part of a model name before the `/`, and its `credential`:

- `pi-login` checks the Pi login for that provider before the run, as [Running a task](running-a-task.md) describes.
  Its `nono` entry names the `upstream` URL the [nono](https://nono.sh) sandbox proxies with that login's key.
  Its `nono` entry may name `injectHeader` and `credentialFormat`.
  `injectHeader` names the HTTP header the proxy fills with the key and defaults to `Authorization`.
  `credentialFormat` names the header value with `{}` where the key goes and defaults to `Bearer {}`.
  A login provider without a `nono` entry runs only without a per-agent sandbox.
- `token-file` reads the token from a file, whose absolute path `tokenFile` takes from the variable `env` names or from `path`.
  `orc run --token-file <path>` takes the path from the flag instead.
  The nono sandbox carries only a Pi login, so a token file provider runs only without a per-agent sandbox.

## Package providers

A `package` provider hands the run no key, since the provider's own Pi package reaches its service.
It takes no `tokenFile` or `tokenCommand`, so it completes the `credential` list beside `pi-login` and `token-file`:

- `packages` lists the Pi package sources, in the form Pi's `settings.json` takes: `npm:`, `git:`, a [git](https://git-scm.com) URL or an absolute path.
- Orc writes them into the run's Pi folder, `session/agent/settings.json`, so the run's Pi loads the package your Pi loads.
- Pi installs an `npm:` source into the run's folder on the first model list, so each run fetches it again.
- Pi installs a `git:` or git URL source pinned to a ref, such as `git:github.com/acme/bridge@v1`, once, on the first run that lists it, and orc moves that copy to `$ORC_HOME/pi-packages/<key>`.
  Each later run and each resume links `session/agent/git/<host>/<path>` to that folder, and Pi loads an installed git source there without fetching or writing it.
  The key is a hash of the source, so a changed ref installs a new copy beside the old one, and orc never removes the old copy.
- A git source with no ref follows its branch, so Pi clones it into each run's own folder, as it does an `npm:` source.
- A source that failed to install stays out of `$ORC_HOME/pi-packages` until a later run installs it.
- An absolute path to a package already on the machine, such as one under `~/.pi/agent/git`, loads without the fetch.
- `env` names variables orc sets for the run's Pi over your environment, for the chat's Pi when `models.orchestrator` names this provider, for the planner's Pi when `models.planner` does, and for the decider's Pi when `models.decider` does, such as the `CLAUDE_CONFIG_DIR` of the account a [Claude Code](https://claude.com/product/claude-code) package runs on.
- The nono sandbox carries only a Pi login, so a package provider runs only without a per-agent sandbox.

## Validation and token files

Orc refuses a `config.json` key it does not know, so a misspelled key never drops a provider unnoticed.
Orc refuses `--token-file` on a provider that takes a Pi login or Pi packages.
`orc run --provider <id>` refuses a run whose implementer model is on another provider, so a token meant for one provider never reaches another.
Orc refuses a token file that is unset, relative, missing, empty, not a regular file or readable by other users.
On a token file provider, Pi reads the run's own Pi folder instead of yours.
So a login stored in your Pi config never stands in for the token.
The run's `models.json` names the token file only through `AGENT_TOKEN_FILE`.
Pi reads the file when it calls the provider and holds the token only in memory, so no run file keeps it.
Orc never copies, moves or deletes the token file.
A provider defined only in the operator's Pi models.json is not carried into a run directory, so use a provider Pi knows built in or one a configured package adds.
