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

import { isValidServerUrl } from '@/core/auth/auth-resolver.ts';
import { selectedProfile } from '@/core/auth/profile-selection.ts';
import { CommandFailedError, InvalidOptionError } from '@/core/commands/command-error.ts';
import { type CommandInvocationContext } from '@/core/commands/invocation-context.ts';
import {
  deleteTokens,
  generateKeychainAccount,
  getToken,
  normalizeServerUrl,
} from '@/core/host/keychain.ts';
import { INVALID_SERVER_URL_MESSAGE } from '@/core/server/server-url-validation.ts';
import type { AuthConnection, CliState } from '@/core/state/state.ts';
import { getActiveConnection, removeConnection } from '@/core/state/state-manager.ts';
import { loadState, updateState } from '@/core/state/state-repository.ts';
import type { Console } from '@/core/ui/console.ts';

import { httpsTokenDowngradeTarget } from './persist-login.ts';
import { requireProfile } from './profiles.ts';
import {
  reportRevokeServerTokenOutcome,
  revokeServerTokenIfPossible,
} from './revoke-server-token.ts';

export interface AuthLogoutOptions {
  server?: string;
  profile?: string;
}

export async function authLogout(
  ctx: CommandInvocationContext,
  options: AuthLogoutOptions = {},
): Promise<void> {
  options = { ...options, profile: options.profile ?? selectedProfile()?.name };
  validateLogoutOptions(options);
  const { console } = ctx;
  const state = loadState();
  const selected = selectConnection(state, options);

  const byActive = options.server === undefined && options.profile === undefined;
  if (selected === undefined || (byActive && !state.auth.isAuthenticated)) {
    console.print(
      options.server === undefined
        ? 'You are already logged out.'
        : 'No saved connection matches this server.',
    );
    return;
  }

  const server = selected.serverUrl;
  const org = selected.orgKey;
  const connections =
    options.server === undefined
      ? [selected]
      : state.auth.connections.filter(
          (connection) =>
            generateKeychainAccount(connection.serverUrl) === generateKeychainAccount(server),
        );
  await revokeTokenBeforeLogout(selected, state.auth.connections, console);

  try {
    await deleteTokens(connections);
  } catch (err) {
    console.warn(
      `Could not delete the local token: ${(err as Error).message}. Continuing with local logout.`,
    );
  }

  let removed: boolean;
  try {
    removed = updateState((latest) => {
      let allRemoved = true;
      for (const saved of connections) {
        const current = latest.auth.connections.find((connection) => connection.id === saved.id);
        if (current === undefined) continue;
        if (current.authenticatedAt === saved.authenticatedAt) removeConnection(latest, saved.id);
        else allRemoved = false;
      }
      return allRemoved;
    });
  } catch (error) {
    throw new CommandFailedError(
      `Local token removed, but logout state could not be updated: ${String(error)}`,
    );
  }

  if (!removed) {
    console.warn('Authentication changed during logout. The newer connection was kept in state.');
    return;
  }

  const displayServerLogout =
    selected.type === 'cloud' && org !== undefined ? `${server} (${org})` : server;
  console.success(`Logged out from: ${displayServerLogout}`);
  suggestRemainingProfiles(state, connections, console);
}

function validateLogoutOptions(options: AuthLogoutOptions): void {
  if (options.server !== undefined && !isValidServerUrl(options.server)) {
    throw new InvalidOptionError(INVALID_SERVER_URL_MESSAGE);
  }
  if (options.server !== undefined && options.profile !== undefined) {
    throw new InvalidOptionError('Use either --server or --profile, not both.');
  }
}

/** After the active profile is removed, nothing is active: name the profiles left to switch to. */
function suggestRemainingProfiles(
  state: CliState,
  removed: readonly AuthConnection[],
  console: Console,
): void {
  const remaining = state.auth.connections.filter((c) => !removed.some((r) => r.id === c.id));
  if (remaining.length > 0 && removed.some((c) => c.id === state.auth.activeConnectionId)) {
    console.print(`Saved profiles: ${remaining.map((c) => c.name).join(', ')}`);
    console.print('→ Pick one: sonar auth switch <profile>');
  }
}

function selectConnection(state: CliState, options: AuthLogoutOptions): AuthConnection | undefined {
  if (options.profile !== undefined) {
    return requireProfile(state, options.profile);
  }
  if (options.server === undefined) {
    return getActiveConnection(state);
  }
  const requested = normalizeServerUrl(options.server);
  return state.auth.connections.find(
    (connection) => normalizeServerUrl(connection.serverUrl) === requested,
  );
}

async function revokeTokenBeforeLogout(
  connection: AuthConnection,
  savedConnections: readonly AuthConnection[],
  console: Console,
): Promise<void> {
  if (httpsTokenDowngradeTarget(savedConnections, connection.serverUrl) !== undefined) {
    console.warn(
      'The server-side token could not be revoked automatically. Revoke it manually on the server if needed. Continuing with local logout.',
    );
    return;
  }

  let token: string | undefined;
  try {
    token = (await getToken(connection)) ?? undefined;
  } catch (err) {
    console.warn(
      `Could not read the local token: ${(err as Error).message}. Continuing with local logout.`,
    );
  }

  const revokeOutcome = await revokeServerTokenIfPossible(connection, token);
  reportRevokeServerTokenOutcome(revokeOutcome, {
    continuingMessage: 'Continuing with local logout.',
    console,
  });
}
