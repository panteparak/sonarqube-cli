/*
 * SonarQube CLI
 * Copyright (C) SonarSource Sàrl
 * mailto:info AT sonarsource DOT com
 *
 * This program is free software; you can redistribute it and/or
 * modify it under the terms of the GNU Lesser General Public
 * License as published by the Free Software Foundation; either
 * version 3 of the License, or (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 * Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public License
 * along with this program; if not, write to the Free Software Foundation,
 * Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301, USA.
 */

// `sonar completion <bash|zsh|fish>`: shell completion for commands and saved profile names

import { type Command, Help } from 'commander';

import { InvalidOptionError } from '@/core/commands/command-error.ts';
import type { CommandInvocationContext } from '@/core/commands/invocation-context.ts';

export const COMPLETION_SHELLS = ['bash', 'zsh', 'fish'] as const;

const PROFILES = 'sonar auth list --format names 2>/dev/null';

/** Visible command names under each command, from the live command tree. */
function commandMap(root: Command): Map<string, string[]> {
  const help = new Help();
  const names = (command: Command) =>
    help
      .visibleCommands(command)
      .map((c) => c.name())
      .filter((name) => name !== 'help');
  const map = new Map([['', names(root)]]);
  for (const child of help.visibleCommands(root)) {
    const subs = names(child);
    if (subs.length > 0) map.set(child.name(), subs);
  }
  return map;
}

function bashScript(map: Map<string, string[]>): string {
  const cases = [...map]
    .filter(([cmd]) => cmd)
    .map(([cmd, subs]) => `        ${cmd}) words="${subs.join(' ')}" ;;`)
    .join('\n');
  return `# sonar completion (bash, zsh). Load with: eval "$(sonar completion bash)"
_sonar() {
  local cur=\${COMP_WORDS[COMP_CWORD]} prev=\${COMP_WORDS[COMP_CWORD-1]} words=""
  if [ "$prev" = "--profile" ] || { [ "$COMP_CWORD" -eq 3 ] && [ "\${COMP_WORDS[1]}" = auth ] &&
      { [ "\${COMP_WORDS[2]}" = switch ] || [ "\${COMP_WORDS[2]}" = rename ]; }; }; then
    COMPREPLY=($(compgen -W "$(${PROFILES})" -- "$cur"))
    return
  fi
  case "$COMP_CWORD" in
    1) words="${map.get('')?.join(' ') ?? ''}" ;;
    2) case "\${COMP_WORDS[1]}" in
${cases}
       esac ;;
  esac
  COMPREPLY=($(compgen -W "$words" -- "$cur"))
}
complete -F _sonar sonar
`;
}

function fishScript(map: Map<string, string[]>): string {
  const top = map.get('') ?? [];
  const subs = [...map]
    .filter(([cmd]) => cmd)
    .map(
      ([cmd, names]) =>
        `complete -c sonar -n '__fish_seen_subcommand_from ${cmd}; and not __fish_seen_subcommand_from ${names.join(' ')}' -f -a '${names.join(' ')}'`,
    );
  return [
    '# sonar completion (fish). Load with: sonar completion fish | source',
    `function __sonar_profiles; ${PROFILES}; end`,
    "complete -c sonar -l profile -x -a '(__sonar_profiles)' -d 'Saved profile'",
    `complete -c sonar -n '__fish_use_subcommand' -f -a '${top.join(' ')}'`,
    ...subs,
    "complete -c sonar -n '__fish_seen_subcommand_from switch rename' -f -a '(__sonar_profiles)'",
    '',
  ].join('\n');
}

export function completion(ctx: CommandInvocationContext, root: Command, shell: string): void {
  const map = commandMap(root);
  switch (shell) {
    case 'bash':
      ctx.console.print(bashScript(map));
      return;
    case 'zsh':
      ctx.console.print(
        `(( $+functions[compdef] )) || { autoload -U +X compinit && compinit -u; }\nautoload -U +X bashcompinit && bashcompinit\n${bashScript(map)}`,
      );
      return;
    case 'fish':
      ctx.console.print(fishScript(map));
      return;
    default:
      throw new InvalidOptionError(
        `Unknown shell '${shell}'.`,
        `Use one of: ${COMPLETION_SHELLS.join(', ')}.`,
      );
  }
}
