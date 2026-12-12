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

// Centralized auth resolver - resolves token + serverUrl from env vars, state, or keychain

import { CommandFailedError } from '@/core/commands/command-error.ts';
import { getToken } from '@/core/host/keychain.ts';
import { okAsync, ResultAsync } from '@/core/result.ts';
import type { Console } from '@/core/ui/console.ts';

import { SONARCLOUD_URL } from '../config-constants.ts';
import { normalizeServerUrl } from '../host/keychain.ts';
import logger from '../observability/logger.ts';
import {
  INVALID_SERVER_URL_MESSAGE,
  invalidCloudServerUrlMessage,
  isValidCloudServerUrl,
  isValidServerUrl,
} from '../server/server-url-validation.ts';
import type { AuthConnection } from '../state/state.ts';
import { findConnectionByName, getActiveConnection } from '../state/state-manager.ts';
import { loadState } from '../state/state-repository.ts';
import { resolveTelemetryIdentity } from '../telemetry/identity-fetch.ts';
import {
  profileDetectionDisabled,
  type ProfileSelection,
  selectedProfile,
} from './profile-selection.ts';

export { isValidServerUrl } from '../server/server-url-validation.ts';

// Re-exported for backward compatibility (lives in server/sonarcloud-region.ts to avoid an import cycle).
export { isSonarQubeCloud, resolveFromEndpoint } from '@/core/server/sonarcloud-region.ts';

export const ENV_TOKEN = 'SONARQUBE_CLI_TOKEN';
export const ENV_SERVER = 'SONARQUBE_CLI_SERVER';
export const ENV_ORG = 'SONARQUBE_CLI_ORG';

export function assertValidServerUrl(serverUrl: string, remediationHint: string): void {
  if (isValidServerUrl(serverUrl)) {
    return;
  }
  throw new CommandFailedError(INVALID_SERVER_URL_MESSAGE, {
    exitCode: 2,
    remediationHint,
  });
}

export function assertValidCloudServerUrl(serverUrl: string, remediationHint: string): void {
  assertValidServerUrl(serverUrl, remediationHint);
  if (isValidCloudServerUrl(serverUrl)) {
    return;
  }
  throw new CommandFailedError(invalidCloudServerUrlMessage(), {
    exitCode: 2,
    remediationHint,
  });
}

/** Fails when a Cloud connection has no organization, before any prompt or write. */
export function requireCloudOrganization({ orgKey }: ResolvedAuth): string {
  if (!orgKey) {
    throw new CommandFailedError(
      'Could not determine the SonarQube Cloud organization for the active connection.',
      { remediationHint: "Run 'sonar auth login' to re-authenticate." },
    );
  }
  return orgKey;
}

export type ResolvedAuthSource = 'env' | 'state';

export type ResolvedAuthInit = {
  token: string;
  serverUrl: string;
  orgKey?: string;
  connectionType: 'cloud' | 'on-premise';
  source: ResolvedAuthSource;
  /** Saved profile this auth came from; absent for env-var auth. */
  profileName?: string;
  /** Why this profile: `--profile flag`, `SONARQUBE_CLI_PROFILE env`, a project file's absolute path, or `active profile`. */
  selectedBy?: string;
};

export class ResolvedAuth {
  readonly token: string;
  readonly serverUrl: string;
  readonly orgKey?: string;
  readonly connectionType: 'cloud' | 'on-premise';
  readonly source: ResolvedAuthSource;
  readonly profileName?: string;
  readonly selectedBy?: string;

  constructor(init: ResolvedAuthInit) {
    this.token = init.token;
    this.serverUrl = init.serverUrl;
    this.orgKey = init.orgKey;
    this.connectionType = init.connectionType;
    this.source = init.source;
    this.profileName = init.profileName;
    this.selectedBy = init.selectedBy;
  }

  comesFromEnv(): boolean {
    return this.source === 'env';
  }
}

/**
 * Resolve authentication from env vars, CLI options, state file, or keychain.
 *
 * Priority:
 *   1. `--profile <name>`, then SONARQUBE_CLI_PROFILE → that saved profile, or an error naming the saved ones
 *   2. SONARQUBE_CLI_TOKEN + SONARQUBE_CLI_SERVER, or SONARQUBE_CLI_TOKEN + SONARQUBE_CLI_ORG (partial: warn, ignore)
 *   3. The saved profile for the server (and organization) a project file in this directory names
 *      (off with --no-detect); none saved for it → step 4, as before profiles
 *   4. The active profile
 *   Tokens come from the keychain account of the chosen profile.
 */
export interface ResolveAuthOptions {
  /** Suppress the "partial env vars" warning. */
  silent?: boolean;
  /** Used for the partial-env warning when `silent` is not set. */
  console?: Console;
}

/** Memoizing auth resolver shared by the command tree and invocation contexts. */
export class AuthResolver {
  private memo?: ResultAsync<ResolvedAuth | null, Error>;

  constructor(private readonly defaults: ResolveAuthOptions = {}) {}

  resolveAuth(
    options?: Pick<ResolveAuthOptions, 'silent'>,
  ): ResultAsync<ResolvedAuth | null, Error> {
    this.memo ??= ResultAsync.fromPromise(
      this.resolveOnce({ ...this.defaults, ...options }),
      (error) => (error instanceof Error ? error : new Error(String(error))),
    );
    return this.memo;
  }

  /** Why resolution returned null: an unknown or tokenless `--profile`. */
  unresolvedReason?: CommandFailedError;

  private async resolveOnce(options: ResolveAuthOptions): Promise<ResolvedAuth | null> {
    const selection = selectedProfile();
    if (selection) {
      return await this.resolveSelectedProfile(selection, options);
    }
    const envAuth = this.resolveFromEnv(options);
    if (envAuth) {
      await resolveTelemetryIdentity(envAuth).catch((err: unknown) => {
        logger.debug(`Failed to resolve env-var telemetry identity: ${(err as Error).message}`);
      });
      return envAuth;
    }
    return await this.resolveFromState(options);
  }

  // Unknown profile or missing token: null plus a reason, never a throw, so `auth login --profile new`
  // and the startup flag lookup that shares this memo still run.
  private async resolveSelectedProfile(
    selection: ProfileSelection,
    options: ResolveAuthOptions,
  ): Promise<ResolvedAuth | null> {
    const state = loadState();
    const connection = findConnectionByName(state, selection.name);
    if (!connection) {
      const names = state.auth.connections.map((c) => c.name);
      this.unresolvedReason = new CommandFailedError(`Profile '${selection.name}' not found.`, {
        exitCode: 2,
        remediationHint:
          names.length > 0
            ? `Available: ${names.join(', ')}`
            : `Run 'sonar auth login --profile ${selection.name}'.`,
      });
      return null;
    }
    const auth = await this.authFromConnection(connection, selection.source);
    if (!auth) {
      this.unresolvedReason = new CommandFailedError(
        `Profile '${selection.name}' has no saved token.`,
        { remediationHint: `Run 'sonar auth login --profile ${selection.name}'.` },
      );
      return null;
    }
    if (!options.silent) {
      await this.warnIfProjectPointsElsewhere(auth, options.console);
    }
    return auth;
  }

  private async warnIfProjectPointsElsewhere(auth: ResolvedAuth, console?: Console): Promise<void> {
    const project = await discoverProjectConnection(console);
    if (project && !projectMatchesConnection(project, auth)) {
      console?.warn(
        `Using profile '${auth.profileName}' (${auth.serverUrl}), but ${project.file} points to ${project.serverUrl}.`,
      );
    }
  }

  private resolveFromEnv(options: ResolveAuthOptions): ResolvedAuth | null {
    const envToken = process.env[ENV_TOKEN];
    const envServer = process.env[ENV_SERVER];
    const envOrg = process.env[ENV_ORG];

    // 1. Both SONARQUBE_CLI_TOKEN + SONARQUBE_CLI_ORG present → assume SQC, but get serverUrl from env in case of SQC US
    if (envToken && envOrg) {
      logger.debug('Using environment variable authentication (SQC)');
      if (envServer) {
        assertValidCloudServerUrl(
          envServer,
          `Set ${ENV_SERVER} to the SonarQube Cloud URL for your region.`,
        );
      }
      return new ResolvedAuth({
        token: envToken,
        serverUrl: envServer ?? SONARCLOUD_URL,
        orgKey: envOrg,
        connectionType: 'cloud',
        source: 'env',
      });
    }

    // 2. Both SONARQUBE_CLI_TOKEN + SONARQUBE_CLI_SERVER env vars present → use them immediately
    if (envToken && envServer) {
      logger.debug('Using environment variable authentication (SQS)');
      assertValidServerUrl(envServer, `Set ${ENV_SERVER} to an HTTP(S) URL with a host.`);
      return new ResolvedAuth({
        token: envToken,
        serverUrl: envServer,
        connectionType: 'on-premise',
        source: 'env',
      });
    }

    // 3. Partial env vars → warn (unless silenced) and ignore both
    if (!options.silent) {
      if (envToken) {
        options.console?.warn(
          `${ENV_TOKEN} is set, but either ${ENV_SERVER} or ${ENV_ORG} are required for environment variable authentication. Falling back to saved credentials.`,
        );
      } else if (envServer || envOrg) {
        const setEnv = envServer ? ENV_SERVER : ENV_ORG;
        options.console?.warn(
          `${setEnv} is set, but ${ENV_TOKEN} is required for environment variable authentication. Falling back to saved credentials.`,
        );
      }
    }
    return null;
  }

  private async resolveFromState(options: ResolveAuthOptions): Promise<ResolvedAuth | null> {
    // Let a corrupt-state read throw here so the user sees the real error
    // instead of a misleading "not authenticated".
    const state = loadState();
    if (state.auth.connections.length > 0 && !profileDetectionDisabled()) {
      const project = await discoverProjectConnection(options.console);
      if (project) {
        const candidates = state.auth.connections.filter((c) =>
          projectMatchesConnection(project, c),
        );
        const chosen =
          candidates.find((c) => c.id === state.auth.activeConnectionId) ?? candidates.at(0);
        if (chosen) {
          return await this.authFromConnection(chosen, project.file);
        }
        // No profile for that server: behave as before profiles (active profile); `auth status` notes the mismatch.
        logger.debug(`${project.file} points to ${project.serverUrl}; no profile saved for it.`);
      }
    }
    const active = getActiveConnection(state);
    return active ? await this.authFromConnection(active, ACTIVE_PROFILE_SOURCE) : null;
  }

  private async authFromConnection(
    active: AuthConnection,
    selectedBy: string,
  ): Promise<ResolvedAuth | null> {
    const serverUrl = active.serverUrl;
    if (!serverUrl) {
      return null;
    }
    assertValidServerUrl(serverUrl, "Run 'sonar auth logout', then 'sonar auth login'.");

    const orgKey = active.orgKey;
    const connectionType = active.type;

    if (connectionType === 'cloud') {
      assertValidCloudServerUrl(
        serverUrl,
        "Run 'sonar auth logout', then 'sonar auth login' with a SonarQube Cloud URL.",
      );
    }

    if (connectionType === 'cloud' && orgKey === undefined) {
      return null;
    }

    const token = await getToken(active);
    if (token) {
      return new ResolvedAuth({
        token,
        serverUrl,
        orgKey,
        connectionType,
        source: 'state',
        profileName: active.name,
        selectedBy,
      });
    }
    return null;
  }
}

export const ACTIVE_PROFILE_SOURCE = 'active profile';

interface ProjectConnection {
  serverUrl: string;
  organization?: string;
  /** Absolute path of the file that named the server. */
  file: string;
}

/** Server and organization the project files in the working directory name; never reads auth. */
async function discoverProjectConnection(console?: Console): Promise<ProjectConnection | null> {
  // Imported lazily: project discovery pulls in modules that import this resolver.
  const { discoverConnectionFromConfig } = await import('@/core/project-discovery/project-info.ts');
  return await discoverConnectionFromConfig(console);
}

function projectMatchesConnection(
  project: ProjectConnection,
  connection: { serverUrl: string; orgKey?: string },
): boolean {
  return (
    normalizeServerUrl(project.serverUrl) === normalizeServerUrl(connection.serverUrl) &&
    (project.organization === undefined || project.organization === connection.orgKey)
  );
}

/** No-op resolver for disabled invocation contexts (never reads env, state, or keychain). */
export class NullAuthResolver extends AuthResolver {
  override resolveAuth(): ResultAsync<ResolvedAuth | null, Error> {
    return okAsync(null);
  }
}
