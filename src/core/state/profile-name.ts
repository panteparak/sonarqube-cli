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

// Profile names derived from the server a login points at, used when no `--profile` is given.

const MAX_PROFILE_NAME = 64;

/** Names the first profile build wrote when no `--profile` was given. */
export const LEGACY_DEFAULT_NAME = /^default(-\d+)?$/;

/**
 * Default profile name for a login: the server's hostname (`-<port>` for a non-default port);
 * for SonarQube Cloud, `<org>.<host>`, since one host holds many organizations.
 */
export function profileNameFor(serverUrl: string, orgKey?: string): string {
  let host = serverUrl;
  try {
    const url = new URL(serverUrl);
    host = url.port ? `${url.hostname}-${url.port}` : url.hostname;
  } catch {
    // Not a URL: sanitize it as-is.
  }
  const name = (orgKey ? `${orgKey}.${host}` : host)
    .toLowerCase()
    .replaceAll(/[^a-z0-9._-]/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .slice(0, MAX_PROFILE_NAME);
  return name || 'profile';
}

/** `base`, or `base-2`, `base-3`, … whichever is not taken; never longer than 64 characters. */
export function uniqueProfileName(base: string, isTaken: (name: string) => boolean): string {
  let name = base;
  let n = 1;
  while (isTaken(name)) {
    n++;
    const suffix = `-${n}`;
    name = base.slice(0, MAX_PROFILE_NAME - suffix.length) + suffix;
  }
  return name;
}
