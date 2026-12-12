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

// Unit tests for picking the saved profile: --profile / SONARQUBE_CLI_PROFILE, project files, active

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';

import { AuthResolver, ENV_SERVER, ENV_TOKEN } from '@/core/auth/auth-resolver.ts';
import {
  ENV_NO_DETECT,
  ENV_PROFILE,
  selectedProfile,
  takeProfileArgs,
} from '@/core/auth/profile-selection.ts';
import type { AuthConnection } from '@/core/state/state.ts';
import { getDefaultState } from '@/core/state/state.ts';
import * as stateRepository from '@/core/state/state-repository.ts';
import * as identityFetch from '@/core/telemetry/identity-fetch.ts';

import { FakeConsole } from '../../../_common/fake-console.ts';
import { createKeychainTestHandle } from '../host/keychain-test-handle.ts';

describe('takeProfileArgs', () => {
  it('removes --profile and --no-detect anywhere before -- and records them', () => {
    const env: NodeJS.ProcessEnv = {};
    const argv = takeProfileArgs(
      [
        'bun',
        'sonar',
        'list',
        'issues',
        '--profile',
        'work',
        '--no-detect',
        '--',
        '--profile',
        'x',
      ],
      env,
    );
    expect(argv).toEqual(['bun', 'sonar', 'list', 'issues', '--', '--profile', 'x']);
    expect(selectedProfile(env)).toEqual({ name: 'work', source: '--profile flag' });
    expect(env[ENV_NO_DETECT]).toBe('1');
  });

  it('accepts --profile=<name> and lets the flag win over the environment', () => {
    const env: NodeJS.ProcessEnv = { [ENV_PROFILE]: 'from-env' };
    expect(selectedProfile(env)).toEqual({ name: 'from-env', source: 'SONARQUBE_CLI_PROFILE env' });
    takeProfileArgs(['bun', 'sonar', '--profile=from-flag', 'auth', 'status'], env);
    expect(selectedProfile(env)).toEqual({ name: 'from-flag', source: '--profile flag' });
  });

  it('leaves a trailing --profile without a value for the command parser to reject', () => {
    expect(takeProfileArgs(['bun', 'sonar', 'auth', 'status', '--profile'], {})).toEqual([
      'bun',
      'sonar',
      'auth',
      'status',
      '--profile',
    ]);
  });
});

describe('AuthResolver profile selection', () => {
  const handle = createKeychainTestHandle();
  let dir: string;
  let spies: Array<{ mockRestore(): void }>;
  const work = profile('work', 'https://sonar.work.example');
  const home = profile('home', 'https://sonar.home.example');

  function profile(name: string, serverUrl: string): AuthConnection {
    return { id: `id-${name}`, name, type: 'on-premise', serverUrl, authenticatedAt: '2026-01-01' };
  }

  function resolve(console = new FakeConsole()) {
    return new AuthResolver({ console }).resolveAuth().orThrow();
  }

  beforeEach(async () => {
    handle.setup();
    dir = mkdtempSync(join(tmpdir(), 'profile-resolution-'));
    const state = getDefaultState('test');
    state.auth.connections = [work, home];
    state.auth.activeConnectionId = work.id;
    state.auth.isAuthenticated = true;
    spies = [
      spyOn(stateRepository, 'loadState').mockReturnValue(state),
      spyOn(process, 'cwd').mockReturnValue(dir),
      spyOn(identityFetch, 'resolveTelemetryIdentity').mockResolvedValue(
        identityFetch.EMPTY_IDENTITY,
      ),
    ];
    await handle.seedToken(work.serverUrl, 'work-token');
    await handle.seedToken(home.serverUrl, 'home-token');
  });

  afterEach(() => {
    for (const spy of spies) spy.mockRestore();
    handle.teardown();
    rmSync(dir, { recursive: true, force: true });
    for (const key of [ENV_PROFILE, ENV_NO_DETECT, ENV_TOKEN, ENV_SERVER]) delete process.env[key];
    delete process.env.__SONARQUBE_CLI_PROFILE_FROM_FLAG;
  });

  const properties = (url: string) =>
    writeFileSync(
      join(dir, 'sonar-project.properties'),
      `sonar.host.url=${url}\nsonar.projectKey=p\n`,
    );

  it('uses the active profile when nothing else applies', async () => {
    const auth = await resolve();
    expect(auth).toMatchObject({
      token: 'work-token',
      profileName: 'work',
      selectedBy: 'active profile',
    });
  });

  it('picks the profile whose server the project file names', async () => {
    properties('https://SONAR.home.example/');
    const auth = await resolve();
    expect(auth).toMatchObject({ token: 'home-token', profileName: 'home' });
    expect(auth?.selectedBy).toEndWith('sonar-project.properties');
  });

  it('--no-detect ignores the project file', async () => {
    properties('https://sonar.home.example');
    process.env[ENV_NO_DETECT] = '1';
    expect((await resolve())?.profileName).toBe('work');
  });

  it('a project server with no saved profile falls back to the active profile, as before profiles', async () => {
    properties('https://sonar.other.example');
    expect(await resolve()).toMatchObject({ profileName: 'work', selectedBy: 'active profile' });
  });

  it('SONARQUBE_CLI_PROFILE wins over the project file and the env token, with a mismatch warning', async () => {
    properties('https://sonar.home.example');
    process.env[ENV_PROFILE] = 'work';
    process.env[ENV_TOKEN] = 'env-token';
    process.env[ENV_SERVER] = 'https://sonar.env.example';
    const console = new FakeConsole();
    const auth = await resolve(console);
    expect(auth).toMatchObject({ token: 'work-token', selectedBy: 'SONARQUBE_CLI_PROFILE env' });
    expect(
      console.findCall('warn', "Using profile 'work' (https://sonar.work.example)"),
    ).toBeDefined();
  });

  it('an unknown profile resolves to nothing and lists the saved ones', async () => {
    process.env[ENV_PROFILE] = 'nope';
    const resolver = new AuthResolver({ console: new FakeConsole() });
    expect(await resolver.resolveAuth().orThrow()).toBeNull();
    expect(resolver.unresolvedReason?.message).toBe("Profile 'nope' not found.");
    expect(resolver.unresolvedReason?.remediationHint).toBe('Available: work, home');
  });

  it('env-var token auth still beats the project file', async () => {
    properties('https://sonar.home.example');
    process.env[ENV_TOKEN] = 'env-token';
    process.env[ENV_SERVER] = 'https://sonar.env.example';
    expect(await resolve()).toMatchObject({ token: 'env-token', source: 'env' });
  });
});
