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

/**
 * Business logic and service helpers for manipulating state.
 * Low-level state.json I/O lives in ./repository/state-repository.ts.
 */

import crypto from 'node:crypto';

import type { ResolvedAuth } from '@/core/auth/auth-resolver.ts';
import { normalizeServerUrl } from '@/core/host/keychain.ts';
import logger from '@/core/observability/logger.ts';
import type { Console } from '@/core/ui/console.ts';

import { version as VERSION } from '../../../package.json';
import { LEGACY_DEFAULT_NAME, profileNameFor, uniqueProfileName } from './profile-name.ts';
import { updateState } from './state-repository.ts';

export { loadState, tryLoadState, updateState } from './state-repository.ts';

import { type AuthConnection, type CliState, type CloudRegion } from './state.ts';

export function authMatchesConnection(auth: ResolvedAuth, conn: AuthConnection): boolean {
  return (
    normalizeServerUrl(auth.serverUrl) === normalizeServerUrl(conn.serverUrl) &&
    (auth.connectionType !== 'cloud' || auth.orgKey === conn.orgKey)
  );
}

/**
 * Get the currently active authentication connection, or undefined if none.
 */
export function getActiveConnection(state: CliState): AuthConnection | undefined {
  if (!state.auth.activeConnectionId) {
    return undefined;
  }
  return state.auth.connections.find((c) => c.id === state.auth.activeConnectionId);
}

/**
 * Generate connection ID from serverUrl and optional orgKey
 */
export function generateConnectionId(serverUrl: string, orgKey?: string): string {
  const input = orgKey ? `${serverUrl}:${orgKey}` : serverUrl;
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 16);
}

export function findConnectionByName(state: CliState, name: string): AuthConnection | undefined {
  return state.auth.connections.find((c) => c.name === name);
}

/** A name the user picks that looks like an old `default` must survive the profile-name migration. */
export function markExplicitProfileName(state: CliState, name: string): void {
  if (LEGACY_DEFAULT_NAME.test(name)) state.auth.profileRenames ??= {};
}

/** The profile called `name`, or the one it was renamed to by the profile-name migration. */
export function findProfile(state: CliState, name: string): AuthConnection | undefined {
  const renamed = state.auth.profileRenames?.[name];
  return (
    findConnectionByName(state, name) ??
    (renamed ? findConnectionByName(state, renamed) : undefined)
  );
}

/**
 * The connection a login to `serverUrl` (and `orgKey`) writes: the named profile when given,
 * else the profile already saved for that server and organization, else one named after the server.
 */
export function loginTarget(
  state: CliState,
  serverUrl: string,
  orgKey: string | undefined,
  name: string | undefined,
): { id: string; name: string; serverUrl: string } {
  const sameServer = state.auth.connections.find(
    (c) => normalizeServerUrl(c.serverUrl) === normalizeServerUrl(serverUrl) && c.orgKey === orgKey,
  );
  const profile =
    name ??
    sameServer?.name ??
    uniqueProfileName(profileNameFor(serverUrl, orgKey), (n) => !!findConnectionByName(state, n));
  const existing = findConnectionByName(state, profile);
  if (existing) {
    return { id: existing.id, name: profile, serverUrl };
  }
  const id = generateConnectionId(serverUrl, orgKey);
  const taken = state.auth.connections.some((c) => c.id === id);
  return {
    id: taken ? generateConnectionId(serverUrl, `${orgKey ?? ''}#${profile}`) : id,
    name: profile,
    serverUrl,
  };
}

/**
 * Add or update the profile a login writes (see `loginTarget`) and make it active.
 * The profile keeps its id, so its keychain account, when it moves to another server or organization.
 */
export function addOrUpdateConnection(
  state: CliState,
  serverUrl: string,
  type: 'cloud' | 'on-premise',
  options?: {
    orgKey?: string;
    region?: CloudRegion;
    tokenName?: string;
    name?: string;
  },
): AuthConnection {
  const target = loginTarget(state, serverUrl, options?.orgKey, options?.name);
  if (options?.name) markExplicitProfileName(state, options.name);

  const connection: AuthConnection = {
    id: target.id,
    name: target.name,
    type,
    serverUrl,
    authenticatedAt: new Date().toISOString(),
  };

  if (options?.orgKey) {
    connection.orgKey = options.orgKey;
  }

  if (options?.region) {
    connection.region = options.region;
  }

  if (options?.tokenName) {
    connection.tokenName = options.tokenName;
  }

  state.auth.connections = [
    ...state.auth.connections.filter((c) => c.id !== target.id),
    connection,
  ];
  state.auth.activeConnectionId = target.id;
  state.auth.isAuthenticated = true;

  return connection;
}

/**
 * Remove a specific connection from state.
 * Clears activeConnectionId and sets isAuthenticated = false when the removed
 * connection was the active one.
 */
export function removeConnection(state: CliState, connectionId: string): void {
  state.auth.connections = state.auth.connections.filter((c) => c.id !== connectionId);
  if (state.auth.activeConnectionId === connectionId) {
    state.auth.activeConnectionId = undefined;
    state.auth.isAuthenticated = false;
  }
}

/**
 * Record an installed binary in state.json under `dependencies.installed[]`.
 * Failures are logged but do not propagate — state writes must not fail an install.
 */
export function recordInstalledDependency(
  id: string,
  version: string,
  path: string,
  console: Console,
): void {
  try {
    updateState((state) => {
      state.dependencies.installed = state.dependencies.installed.filter(
        (dependency) => dependency.id !== id,
      );
      state.dependencies.installed.push({
        id,
        version,
        path,
        updatedAt: new Date().toISOString(),
        updatedByCliVersion: VERSION,
      });
    });
  } catch (err) {
    console.warn(`Failed to update state: ${(err as Error).message}`);
    logger.warn(`Failed to update state: ${(err as Error).message}`);
  }
}
