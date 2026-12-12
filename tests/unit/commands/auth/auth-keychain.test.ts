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

// Unit tests for keychain token storage

import { afterEach, beforeEach, expect, it } from 'bun:test';

import { deleteToken, getToken, saveToken } from '@/core/host/keychain.ts';

import { createKeychainTestHandle } from '../../core/host/keychain-test-handle.ts';

const handle = createKeychainTestHandle();
beforeEach(() => handle.setup());
afterEach(() => handle.teardown());

const cloudA = { id: 'cloud-a', serverUrl: 'https://sonarcloud.io' };
const cloudB = { id: 'cloud-b', serverUrl: 'https://sonarcloud.io' };
const server = { id: 'server', serverUrl: 'https://sq.example.com:9000/sonar' };

it('keychain: save and get token per connection', async () => {
  await saveToken(cloudA, 'squ_abc123');
  expect(await getToken(cloudA)).toBe('squ_abc123');
  expect(handle.accounts()).toEqual({ 'connection/cloud-a': 'squ_abc123' });
});

it('keychain: get non-existent token returns null', async () => {
  expect(await getToken({ id: 'missing', serverUrl: 'https://nonexistent.io' })).toBeNull();
});

it('keychain: two profiles on one host keep separate tokens', async () => {
  await saveToken(cloudA, 'token-a');
  await saveToken(cloudB, 'token-b');

  expect(await getToken(cloudA)).toBe('token-a');
  expect(await getToken(cloudB)).toBe('token-b');
});

it('keychain: deleting one profile token does not affect others', async () => {
  await saveToken(cloudA, 'token-a');
  await saveToken(cloudB, 'token-b');

  await deleteToken(cloudA);

  expect(await getToken(cloudA)).toBeNull();
  expect(await getToken(cloudB)).toBe('token-b');
});

it('keychain: moves a pre-profiles hostname token to the connection account on first read', async () => {
  await handle.seedToken(server.serverUrl, 'legacy-token');

  expect(await getToken(server)).toBe('legacy-token');
  expect(handle.accounts()).toEqual({ 'connection/server': 'legacy-token' });
});

it('keychain: delete also clears a pre-profiles hostname token', async () => {
  await handle.seedToken(server.serverUrl, 'legacy-token');

  await deleteToken(server);

  expect(handle.accounts()).toEqual({});
});
