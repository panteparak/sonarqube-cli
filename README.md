# sonarqube-cli fork builds: named auth profiles (#1063)

Prebuilt `sonar` binaries kept for safe keeping. This orphan branch holds only build output; the source is on the feature branches.

| | |
|---|---|
| Version | 1.15.0 + profiles, named after their server |
| Built from | [`74933929`](https://github.com/panteparak/sonarqube-cli/commit/74933929286de2cd315543bcb4e80813e75ce713) (`feat/profiles-host-names`, top of the stack) |
| Built by | fork CI, [run 49027338337](https://github.com/panteparak/sonarqube-cli/actions/runs/49027338337) (`.github/workflows/fork-build.yml`) |
| Pull requests | [#1](https://github.com/panteparak/sonarqube-cli/pull/1) CI · [#2](https://github.com/panteparak/sonarqube-cli/pull/2) profiles · [#3](https://github.com/panteparak/sonarqube-cli/pull/3) resolution · [#4](https://github.com/panteparak/sonarqube-cli/pull/4) integrate · [#5](https://github.com/panteparak/sonarqube-cli/pull/5) completion · [#7](https://github.com/panteparak/sonarqube-cli/pull/7) host names |

| File | Platform |
|---|---|
| `sonar-macos-arm64.gz` | macOS, Apple Silicon |
| `sonar-linux-x64.gz` | Linux x86-64 (glibc) |
| `sonar-linux-arm64.gz` | Linux arm64 (glibc) |

Files are gzipped because GitHub refuses files over 100 MB. `SHA256SUMS` covers the `.gz` files, `SHA256SUMS.uncompressed` the binaries.

## Install

Pick your platform:

```bash
PLATFORM=macos-arm64   # or linux-x64, linux-arm64
```

Download, check and unpack:

```bash
BASE=https://github.com/panteparak/sonarqube-cli/raw/binaries
curl -fLO "$BASE/sonar-$PLATFORM.gz"
curl -fLO "$BASE/SHA256SUMS"
shasum -a 256 -c --ignore-missing SHA256SUMS     # Linux: sha256sum -c --ignore-missing SHA256SUMS
gunzip "sonar-$PLATFORM.gz"
chmod +x "sonar-$PLATFORM"
```

Install over the official CLI, keeping a backup (official installer location):

```bash
BIN=~/.local/share/sonarqube-cli/bin
mkdir -p "$BIN"
[ -f "$BIN/sonar" ] && cp "$BIN/sonar" "$BIN/sonar.bak"
mv "sonar-$PLATFORM" "$BIN/sonar"
sonar --version
```

No official CLI yet? Put `$BIN` on your `PATH` (`export PATH="$HOME/.local/share/sonarqube-cli/bin:$PATH"` in `~/.zshrc` or `~/.bashrc`).

macOS:
- A binary downloaded by a browser is quarantined: `xattr -d com.apple.quarantine "$BIN/sonar"`.
- The first command that reads your token asks for keychain access ("sonarqube-cli"), because this binary is signed differently from the one that saved it. Click **Always Allow**.

Roll back: `mv "$BIN/sonar.bak" "$BIN/sonar"`.

## First run

Existing logins (and `default` profiles from earlier fork builds) become profiles named after their server, e.g. `sonarqube.tools.internal.teparak.dev`, and the old name still works with `--profile`; the token moves to its own keychain account on first read. An older official CLI then no longer finds it: run `sonar auth login` with it if you roll back.

```bash
sonar auth login --profile work -s https://sonarqube.example.com
sonar auth login --profile cloud -o my-org
sonar auth list                      # * marks the active profile
sonar auth switch work
sonar auth rename work work-onprem
sonar auth status                    # shows Profile and why it was picked
sonar list issues --profile cloud    # one command, another profile
```

Which profile a command uses: `--profile`, then `SONARQUBE_CLI_PROFILE`, then `SONARQUBE_CLI_TOKEN` + `SONARQUBE_CLI_SERVER`/`SONARQUBE_CLI_ORG`, then the profile for the server in `sonar-project.properties` (off with `--no-detect`), then the active profile.

Pin an agent to a profile: `sonar integrate claude --profile work`.

Shell completion:

```bash
eval "$(sonar completion zsh)"       # ~/.zshrc
eval "$(sonar completion bash)"      # ~/.bashrc
sonar completion fish | source       # ~/.config/fish/config.fish
```
