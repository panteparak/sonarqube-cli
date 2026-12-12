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

// Integration tests for picking the profile: --profile anywhere, SONARQUBE_CLI_PROFILE, sonar-project.properties

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { TestHarness } from '../../harness';

describe('profile resolution', () => {
  let harness: TestHarness;
  let work: string;
  let home: string;

  beforeEach(async () => {
    harness = await TestHarness.create();
    work = (await harness.newFakeServer().withAuthToken('work-token').start()).baseUrl();
    home = (await harness.newFakeServer().withAuthToken('home-token').start()).baseUrl();
    harness
      .state()
      .withProfile('work', work, 'work-token', { active: true })
      .withProfile('home', home, 'home-token');
  });

  afterEach(async () => {
    await harness.dispose();
  });

  const properties = (url: string) =>
    harness.cwd.writeFile(
      'sonar-project.properties',
      `sonar.host.url=${url}\nsonar.projectKey=p\n`,
    );
  const status = async (args = '') => {
    const result = await harness.run(`auth status --format json ${args}`);
    return {
      ...result,
      json: JSON.parse(result.stdout) as { server?: string; profile?: string; selectedBy?: string },
    };
  };

  it('uses the active profile and says so', async () => {
    const { exitCode, json } = await status();
    expect(exitCode).toBe(0);
    expect(json).toMatchObject({
      server: work,
      profile: 'work',
      selectedBy: 'active profile',
    });
  });

  it('picks the profile for the server sonar-project.properties names', async () => {
    properties(`${home}/`);
    const { json } = await status();
    expect(json.server).toBe(home);
    expect(json.profile).toBe('home');
    expect(json.selectedBy).toEndWith('sonar-project.properties');
  });

  it('--profile anywhere on the line wins over the project file and warns about it', async () => {
    properties(home);
    const after = await harness.run('auth status --profile work');
    expect(after.exitCode).toBe(0);
    expect(after.stdout).toContain(work);
    expect(after.stderr).toContain(`Using profile 'work' (${work}), but`);

    const before = await harness.run('--profile=work auth status --format json');
    expect(JSON.parse(before.stdout)).toMatchObject({
      server: work,
      profile: 'work',
      selectedBy: '--profile flag',
    });
  });

  it('SONARQUBE_CLI_PROFILE selects a profile; the flag beats it', async () => {
    const env = { extraEnv: { SONARQUBE_CLI_PROFILE: 'home' } };
    expect(JSON.parse((await harness.run('auth status --format json', env)).stdout).server).toBe(
      home,
    );
    expect(
      JSON.parse((await harness.run('auth status --format json --profile work', env)).stdout)
        .server,
    ).toBe(work);
  });

  it('--no-detect ignores the project file', async () => {
    properties(home);
    expect((await status('--no-detect')).json.server).toBe(work);
  });

  it('falls back to the active profile when the project file names a server with no saved profile', async () => {
    properties('https://sonar.unknown.example');
    const result = await harness.run('auth status');
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(work);
    expect(result.stdout).toContain('This project expects a different connection');
  });

  it('an unknown --profile fails and lists the saved profiles', async () => {
    const result = await harness.run('list issues --profile nope');
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("Profile 'nope' not found.");
    expect(result.stderr).toContain('Available: work, home');
  });

  it('does not send a project key from a file for another server to the chosen profile', async () => {
    properties(home);
    const result = await harness.run('list issues --profile work');
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain(`This directory's project is on ${home}`);
    expect(result.stderr).toContain('--project <key>');
  });
});
