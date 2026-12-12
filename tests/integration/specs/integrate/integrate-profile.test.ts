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

// Integration tests for `sonar integrate <agent> --profile <name>`: the agent's hooks and MCP server use that profile

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { hookScriptName, TestHarness } from '../../harness';
import { getInstalledIntegration } from './state-helpers';

describe('integrate --profile', () => {
  let harness: TestHarness;
  let work: string;

  beforeEach(async () => {
    harness = await TestHarness.create();
    await harness.newFakeBinariesServer().start();
    work = (
      await harness.newFakeServer().withAuthToken('work-token').withProject('proj').start()
    ).baseUrl();
    const home = (await harness.newFakeServer().withAuthToken('home-token').start()).baseUrl();
    harness
      .state()
      .withProfile('home', home, 'home-token', { active: true })
      .withProfile('work', work, 'work-token')
      .withSecretsBinaryInstalled();
  });

  afterEach(async () => {
    await harness.dispose();
  });

  const preToolScript = () =>
    harness.userHome.file(
      '.claude',
      'hooks',
      'sonar-secrets',
      'build-scripts',
      hookScriptName('pretool-secrets'),
    );
  const mcpArgs = () =>
    (
      harness.userHome.file('.claude.json').asJson() as {
        mcpServers?: { sonarqube?: { args?: string[] } };
      }
    ).mcpServers?.sonarqube?.args ?? [];

  it(
    'bakes --profile into the hook scripts and the MCP server, and records it',
    async () => {
      const result = await harness.run('integrate claude --non-interactive --profile work');

      expect(result.exitCode).toBe(0);
      expect(preToolScript().asText()).toContain('sonar hook claude-pre-tool-use --profile work');
      expect(mcpArgs().join(' ')).toContain('--profile work');
      const features = getInstalledIntegration(harness, 'claude-code')?.features ?? [];
      expect(features.some((f) => f.attrs?.profile === 'work')).toBe(true);
    },
    { timeout: 30000 },
  );

  it(
    'without --profile, the agent resolves the profile at run time as before',
    async () => {
      const result = await harness.run('integrate claude --non-interactive');

      expect(result.exitCode).toBe(0);
      expect(preToolScript().asText()).not.toContain('--profile');
      expect(mcpArgs()).not.toContain('--profile');
    },
    { timeout: 30000 },
  );
});
