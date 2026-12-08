const implicitGroups = [
  "system_read_macos",
  "system_read_linux_core",
  "system_write_macos",
  "system_write_linux",
  "user_tools",
  "homebrew_macos",
  "homebrew_linux",
  "dangerous_commands",
  "dangerous_commands_macos",
  "dangerous_commands_linux"
]

const systemReadDirs = [
  "/usr/bin",
  "/usr/lib",
  "/usr/libexec",
  "/usr/share",
  "/bin",
  "/lib",
  "/lib64",
  "/dev",
  "/etc/ssl/certs",
  "/System/Library",
  "/System/Volumes/Preboot/Cryptexes/OS",
  "/private/var/db/dyld",
  "/private/var/db/timezone"
]

const systemReadFiles = [
  "/etc/hosts",
  "/etc/resolv.conf",
  "/etc/nsswitch.conf",
  "/etc/localtime",
  "/etc/ssl/cert.pem",
  "/etc/ssl/openssl.cnf"
]

interface ReviewProfile {
  readonly meta: { readonly name: string, readonly description: string }
  readonly groups: { readonly exclude: ReadonlyArray<string> }
  readonly security: { readonly signal_mode: string, readonly capability_elevation: boolean }
  readonly filesystem: {
    readonly allow: ReadonlyArray<string>
    readonly read: ReadonlyArray<string>
    readonly read_file: ReadonlyArray<string>
    readonly write_file: ReadonlyArray<string>
  }
  readonly workdir: { readonly access: string }
  readonly unsafe_macos_seatbelt_rules: ReadonlyArray<string>
}

export const reviewProfile = (
  copy: string,
  state: string,
  runtimeDirs: ReadonlyArray<string>,
  inputFiles: ReadonlyArray<string>
): ReviewProfile => ({
  meta: { name: "orc-review", description: "Read the review copy without changing it" },
  groups: { exclude: implicitGroups },
  security: { signal_mode: "isolated", capability_elevation: false },
  filesystem: {
    allow: [state],
    read: [...systemReadDirs, ...runtimeDirs, copy],
    read_file: [...systemReadFiles, ...inputFiles],
    write_file: ["/dev/null"]
  },
  workdir: { access: "none" },
  unsafe_macos_seatbelt_rules: [
    "(deny network-outbound (regex #\"^/\"))",
    "(allow network-outbound (path \"/private/var/run/mDNSResponder\"))"
  ]
})
