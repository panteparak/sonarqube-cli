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

// Integration tests for `sonar completion` and `sonar auth list --format names`

import { spawnSync } from 'node:child_process';

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { IS_WINDOWS, TestHarness } from '../../harness';

describe('shell completion', () => {
  let harness: TestHarness;

  beforeEach(async () => {
    harness = await TestHarness.create();
    harness
      .state()
      .withProfile('work', 'https://sonar.work.example', 'w', { active: true })
      .withProfile('home', 'https://sonar.home.example', 'h');
  });

  afterEach(async () => {
    await harness.dispose();
  });

  it('auth list --format names prints one profile name per line', async () => {
    const result = await harness.run('auth list --format names');
    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim().split('\n')).toEqual(['work', 'home']);
  });

  it.skipIf(IS_WINDOWS)(
    'the bash script completes commands, subcommands and profile names',
    async () => {
      const script = (await harness.run('completion bash')).stdout;
      // `sonar` inside the script lists profiles: stand it in with the names this harness prints.
      const names = (await harness.run('auth list --format names')).stdout
        .trim()
        .replaceAll('\n', ' ');
      const probe = `
sonar() { printf '%s\\n' ${names}; }
${script}
t() { COMP_WORDS=("$@"); COMP_CWORD=$(( $# - 1 )); _sonar; echo "\${COMPREPLY[*]}"; }
t sonar au; t sonar auth sw; t sonar auth switch ""; t sonar list issues --profile h`;
      const out = spawnSync('bash', ['-c', probe], { encoding: 'utf8' }).stdout.trim().split('\n');
      expect(out).toEqual(['auth', 'switch', 'work home', 'home']);
    },
  );

  it('rejects an unknown shell', async () => {
    const result = await harness.run('completion tcsh');
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("Unknown shell 'tcsh'.");
  });
});
