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

// Which saved profile an invocation asked for: `--profile <name>` anywhere on the command line, or SONARQUBE_CLI_PROFILE.

export const ENV_PROFILE = 'SONARQUBE_CLI_PROFILE';
export const ENV_NO_DETECT = 'SONARQUBE_CLI_NO_DETECT';
// Set by takeProfileArgs so the selection can say it came from the flag, not the environment.
const ENV_PROFILE_FROM_FLAG = '__SONARQUBE_CLI_PROFILE_FROM_FLAG';

export const PROFILE_FLAG_SOURCE = '--profile flag';
export const PROFILE_ENV_SOURCE = `${ENV_PROFILE} env`;

export interface ProfileSelection {
  name: string;
  source: typeof PROFILE_FLAG_SOURCE | typeof PROFILE_ENV_SOURCE;
}

/**
 * Removes `--profile <name>`, `--profile=<name>` and `--no-detect` from argv (up to `--`) and
 * records them in the environment, so every resolver in this process and every `sonar` it spawns
 * sees the same choice. Read before Commander parses: auth resolves before the command runs.
 */
export function takeProfileArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): string[] {
  const kept: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      kept.push(...argv.slice(i));
      break;
    }
    if (arg === '--no-detect') {
      env[ENV_NO_DETECT] = '1';
    } else if (arg === '--profile' && i + 1 < argv.length) {
      setFlagProfile(argv[++i], env);
    } else if (arg.startsWith('--profile=')) {
      setFlagProfile(arg.slice('--profile='.length), env);
    } else {
      kept.push(arg);
    }
  }
  return kept;
}

function setFlagProfile(name: string, env: NodeJS.ProcessEnv): void {
  env[ENV_PROFILE] = name;
  env[ENV_PROFILE_FROM_FLAG] = '1';
}

export function selectedProfile(
  env: NodeJS.ProcessEnv = process.env,
): ProfileSelection | undefined {
  const name = env[ENV_PROFILE]?.trim();
  if (!name) {
    return undefined;
  }
  return {
    name,
    source: env[ENV_PROFILE_FROM_FLAG] === '1' ? PROFILE_FLAG_SOURCE : PROFILE_ENV_SOURCE,
  };
}

export function profileDetectionDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env[ENV_NO_DETECT];
  return value === '1' || value === 'true';
}
