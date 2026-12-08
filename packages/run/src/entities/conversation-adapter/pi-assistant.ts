import { Data, Duration, Effect, type FileSystem } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { providerEnvOf, readOrcConfig } from "../../shared/config/index"
import { collectOutput } from "../../shared/process/index"
import { type Argv, textInput } from "../../shared/sandbox/index"

export class DeciderUnheard extends Data.TaggedError("DeciderUnheard")<{
  readonly reason: string
}> {}

export interface DeciderRequest {
  readonly policy: string
  readonly prompt: string
}

export type AskModel = (request: DeciderRequest) => Effect.Effect<string, DeciderUnheard, FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner>

const deciderArgv = (model: string, policy: string): Argv => [
  "pi", "-p", "--mode", "text", "--no-session", "--no-tools", "--no-skills", "--no-context-files",
  "--model", model, "--thinking", "low", "--system-prompt", policy
]

export const askPiAssistant = (home: string, timeoutMillis: number): AskModel =>
  Effect.fnUntraced(function*(request: DeciderRequest) {
    const config = yield* readOrcConfig(home).pipe(Effect.mapError(() => new DeciderUnheard({ reason: "Could not read the Orc config." })))
    const model = config.models?.decider
    if (model === undefined) {
      return yield* new DeciderUnheard({ reason: "The Orc config has no models.decider." })
    }
    const [program, ...args] = deciderArgv(model, request.policy)
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    // Pi still needs the shell's environment when a provider overrides a variable.
    const handle = yield* spawner.spawn(ChildProcess.make(program, args, { cwd: home, env: providerEnvOf(config, model), extendEnv: true, stdin: textInput(request.prompt) }))
    const { stdout, exitCode } = yield* collectOutput(handle)
    if (exitCode !== 0) {
      return yield* new DeciderUnheard({ reason: `Pi exited with code ${exitCode} without a usable reply.` })
    }
    return stdout
  },
  Effect.scoped,
  Effect.timeoutOrElse({ duration: Duration.millis(timeoutMillis), orElse: () => Effect.fail(new DeciderUnheard({ reason: "Pi timed out before returning a usable reply." })) }),
  Effect.catchTag("PlatformError", () => Effect.fail(new DeciderUnheard({ reason: "Could not start Pi or read its output." }))))
