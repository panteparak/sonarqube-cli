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

// Saved logins as named profiles: list, switch the active one, rename.

import { InvalidOptionError } from '@/core/commands/command-error.ts';
import type { CommandInvocationContext } from '@/core/commands/invocation-context.ts';
import type { AuthConnection, CliState } from '@/core/state/state.ts';
import {
  findConnectionByName,
  findProfile,
  markExplicitProfileName,
} from '@/core/state/state-manager.ts';
import { loadState, updateState } from '@/core/state/state-repository.ts';

export const PROFILE_LIST_FORMATS = ['text', 'json', 'names'] as const;

const PROFILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function assertValidProfileName(name: string, label: string): void {
  if (!PROFILE_NAME.test(name)) {
    throw new InvalidOptionError(
      `Invalid ${label} value '${name}'.`,
      'Use 1-64 letters, digits, dots, underscores or hyphens, starting with a letter or digit.',
    );
  }
}

export function unknownProfileError(name: string, state: CliState): InvalidOptionError {
  const names = state.auth.connections.map((c) => c.name);
  return new InvalidOptionError(
    `Profile '${name}' not found.`,
    names.length > 0
      ? `Available: ${names.join(', ')}`
      : 'No profiles saved. Run: sonar auth login --profile <name>',
  );
}

export function requireProfile(state: CliState, name: string): AuthConnection {
  const connection = findProfile(state, name);
  if (!connection) {
    throw unknownProfileError(name, state);
  }
  return connection;
}

function describeTarget(connection: AuthConnection): string {
  return connection.orgKey
    ? `${connection.serverUrl} (${connection.orgKey})`
    : connection.serverUrl;
}

export function authList(ctx: CommandInvocationContext, options: { format?: string }): void {
  const state = loadState();
  const activeId = state.auth.activeConnectionId;
  const profiles = state.auth.connections.map((c) => ({
    name: c.name,
    serverUrl: c.serverUrl,
    organization: c.orgKey ?? null,
    type: c.type,
    active: c.id === activeId,
  }));

  if (options.format === 'names') {
    // One name per line, for shell completion.
    if (profiles.length > 0) ctx.console.print(profiles.map((p) => p.name).join('\n'));
    return;
  }
  if (options.format === 'json') {
    ctx.console.print(JSON.stringify({ profiles }, null, 2));
    return;
  }
  if (profiles.length === 0) {
    ctx.console.print('No saved profiles. Run: sonar auth login --profile <name>');
    return;
  }
  const width = Math.max(...profiles.map((p) => p.name.length));
  for (const [i, connection] of state.auth.connections.entries()) {
    const marker = profiles[i]?.active ? '*' : ' ';
    ctx.console.print(`${marker} ${connection.name.padEnd(width)}  ${describeTarget(connection)}`);
  }
  for (const [from, to] of Object.entries(state.auth.profileRenames ?? {})) {
    if (!findConnectionByName(state, from) && findConnectionByName(state, to)) {
      ctx.console.print(
        `Profile '${from}' is now '${to}'; '${from}' still works. Re-run 'sonar integrate <agent>' to update saved hooks.`,
      );
    }
  }
}

// Validate before updateState: errors thrown inside it lose their remediation hint.
export function authSwitch(ctx: CommandInvocationContext, name: string): void {
  requireProfile(loadState(), name);
  const connection = updateState((state) => {
    const target = requireProfile(state, name);
    state.auth.activeConnectionId = target.id;
    state.auth.isAuthenticated = true;
    return target;
  });
  ctx.console.success(`Switched to profile '${name}': ${describeTarget(connection)}`);
}

export function authRename(ctx: CommandInvocationContext, from: string, to: string): void {
  assertValidProfileName(to, 'new name');
  const before = loadState();
  requireProfile(before, from);
  if (from !== to && findConnectionByName(before, to)) {
    throw new InvalidOptionError(`Profile '${to}' already exists.`);
  }
  updateState((state) => {
    const target = requireProfile(state, from);
    if (from !== to && findConnectionByName(state, to)) {
      throw new InvalidOptionError(`Profile '${to}' already exists.`);
    }
    target.name = to;
    markExplicitProfileName(state, to);
  });
  ctx.console.success(`Renamed profile '${from}' to '${to}'`);
}
