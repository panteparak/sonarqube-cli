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

// Unit tests for the shell completion scripts

import { describe, expect, it } from 'bun:test';
import { Command } from 'commander';

import { completion } from '@/commands/completion.ts';

import { FakeConsole } from '../../_common/fake-console.ts';

function script(shell: string): string {
  const root = new Command('sonar');
  const auth = root.command('auth');
  auth.command('switch');
  auth.command('list');
  root.command('hook', { hidden: true }).command('x');
  const console = new FakeConsole();
  completion({ console } as never, root, shell);
  return console.calls.map((call) => call.args.join(' ')).join('\n');
}

describe('completion', () => {
  it('fish completes --profile and auth switch/rename with saved names, and visible commands', () => {
    const fish = script('fish');
    expect(fish).toContain("complete -c sonar -l profile -x -a '(__sonar_profiles)'");
    expect(fish).toContain("complete -c sonar -n '__fish_use_subcommand' -f -a 'auth'");
    expect(fish).toContain("-f -a 'switch list'");
    expect(fish).toContain('sonar auth list --format names');
    expect(fish).not.toContain('hook');
  });

  it('zsh loads the bash script through bashcompinit', () => {
    const zsh = script('zsh');
    expect(zsh).toContain('bashcompinit');
    expect(zsh).toContain('complete -F _sonar sonar');
  });
});
