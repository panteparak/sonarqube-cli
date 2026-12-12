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

// Integration tests for named profiles: auth login --profile, auth list, switch, rename, logout --profile

import { readFileSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { profileNameFor } from '@/core/state/profile-name.ts';

import { TestHarness } from '../../harness';

interface SavedConnection {
  id: string;
  name: string;
  serverUrl: string;
}

describe('auth profiles', () => {
  let harness: TestHarness;

  beforeEach(async () => {
    harness = await TestHarness.create();
  });

  afterEach(async () => {
    await harness.dispose();
  });

  const auth = () =>
    harness.stateJsonFile.asJson().auth as {
      activeConnectionId?: string;
      connections: SavedConnection[];
    };
  const tokens = () =>
    (
      JSON.parse(readFileSync(harness.keychainJsonFile, 'utf-8')) as {
        tokens: Record<string, string>;
      }
    ).tokens;

  it('keeps one saved login per profile, each with its own token, on the same server', async () => {
    const server = await harness.newFakeServer().withAuthToken('admin-token').start();

    const first = await harness.runWithStdin(
      `auth login --with-token --server ${server.baseUrl()} --profile admin`,
      'admin-token\n',
    );
    expect(first.exitCode).toBe(0);
    const second = await harness.runWithStdin(
      `auth login --with-token --server ${server.baseUrl()} --profile ci`,
      'admin-token\n',
    );
    expect(second.exitCode).toBe(0);

    const { connections, activeConnectionId } = auth();
    expect(connections.map((c) => c.name)).toEqual(['admin', 'ci']);
    expect(activeConnectionId).toBe(connections[1]?.id);
    expect(Object.keys(tokens()).sort()).toEqual(
      connections.map((c) => `connection/${c.id}`).sort(),
    );
  });

  it('lists profiles and marks the active one', async () => {
    harness
      .state()
      .withProfile('work', 'https://sonar.work.example', 'work-token')
      .withProfile('oss', 'https://sonarcloud.io', 'oss-token', {
        orgKey: 'oss-org',
        active: true,
      });

    const text = await harness.run('auth list');
    expect(text.exitCode).toBe(0);
    expect(text.stdout).toContain('  work  https://sonar.work.example');
    expect(text.stdout).toContain('* oss   https://sonarcloud.io (oss-org)');

    const json = await harness.run('auth list --format json');
    expect(JSON.parse(json.stdout)).toEqual({
      profiles: [
        {
          name: 'work',
          serverUrl: 'https://sonar.work.example',
          organization: null,
          type: 'on-premise',
          active: false,
        },
        {
          name: 'oss',
          serverUrl: 'https://sonarcloud.io',
          organization: 'oss-org',
          type: 'cloud',
          active: true,
        },
      ],
    });
  });

  it('switches the active profile and rejects an unknown one with the available names', async () => {
    harness
      .state()
      .withProfile('work', 'https://sonar.work.example', 'work-token', { active: true })
      .withProfile('home', 'https://sonar.home.example', 'home-token');

    const switched = await harness.run('auth switch home');
    expect(switched.exitCode).toBe(0);
    expect(auth().activeConnectionId).toBe('profile-home');

    const unknown = await harness.run('auth switch nope');
    expect(unknown.exitCode).not.toBe(0);
    expect(unknown.stderr).toContain("Profile 'nope' not found.");
    expect(unknown.stderr).toContain('Available: work, home');
  });

  it('renames a profile without touching its token', async () => {
    harness.state().withProfile('work', 'https://sonar.work.example', 'work-token', {
      active: true,
    });

    const renamed = await harness.run('auth rename work client-a');
    expect(renamed.exitCode).toBe(0);
    expect(auth().connections.map((c) => c.name)).toEqual(['client-a']);
    expect(tokens()).toEqual({ 'connection/profile-work': 'work-token' });

    const invalid = await harness.run('auth rename client-a "bad name"');
    expect(invalid.exitCode).not.toBe(0);
  });

  it('logs out one profile and keeps the others', async () => {
    harness
      .state()
      .withProfile('work', 'https://sonar.work.example', 'work-token', { active: true })
      .withProfile('home', 'https://sonar.home.example', 'home-token');

    const result = await harness.run('auth logout --profile home');
    expect(result.exitCode).toBe(0);
    expect(auth().connections.map((c) => c.name)).toEqual(['work']);
    expect(auth().activeConnectionId).toBe('profile-work');
    expect(tokens()).toEqual({ 'connection/profile-work': 'work-token' });
  });

  it('renames a default profile after its server and still accepts the old name', async () => {
    const server = await harness.newFakeServer().withAuthToken('default-token').start();
    harness.state().withProfile('default', server.baseUrl(), 'default-token', { active: true });
    const hostName = profileNameFor(server.baseUrl());

    const list = await harness.run('auth list');
    expect(list.exitCode).toBe(0);
    expect(list.stdout).toContain(`* ${hostName}`);
    expect(list.stdout).toContain(`Profile 'default' is now '${hostName}'; 'default' still works.`);

    const status = await harness.run('auth status --profile default --format json');
    expect(status.exitCode).toBe(0);
    expect(JSON.parse(status.stdout)).toMatchObject({ profile: hostName });
  });
});
