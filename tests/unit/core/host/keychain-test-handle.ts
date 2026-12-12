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
 * Test helper that uses the file-based keychain backend
 * (SONARQUBE_CLI_KEYCHAIN_FILE) to avoid touching the real OS credential store.
 *
 * Call setup() in beforeEach and teardown() in afterEach.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { clearSecretCache, generateKeychainAccount } from '@/core/host/keychain.ts';

export interface KeychainTestHandle {
  /**
   * Seed a token under the server's hostname account (the pre-profiles account, which
   * `getToken` moves to the connection's own account on first read) and clear the cache.
   */
  seedToken(serverUrl: string, token: string): Promise<void>;
  /**
   * Seed a token under the `hostname:org` account an older CLI used, and clear the cache.
   */
  seedLegacyToken(serverUrl: string, token: string, org: string): void;
  /** Same as seedToken. */
  saveToken(serverUrl: string, token: string): Promise<void>;
  /** Read the raw keychain file: account to token. */
  accounts(): Record<string, string>;
  setup(): void;
  teardown(): void;
}

export function createKeychainTestHandle(): KeychainTestHandle {
  let testDir = '';
  let savedKeychainFile: string | undefined;

  const readStore = (): { tokens: Record<string, string> } => {
    const keychainFile = join(testDir, 'keychain.json');
    return existsSync(keychainFile)
      ? (JSON.parse(readFileSync(keychainFile, 'utf-8')) as { tokens: Record<string, string> })
      : { tokens: {} };
  };
  const seedAccount = (account: string, token: string): void => {
    const store = readStore();
    store.tokens[account] = token;
    writeFileSync(join(testDir, 'keychain.json'), JSON.stringify(store), 'utf-8');
    clearSecretCache();
  };

  return {
    seedToken(serverUrl: string, token: string) {
      seedAccount(generateKeychainAccount(serverUrl), token);
      return Promise.resolve();
    },

    seedLegacyToken(serverUrl: string, token: string, org: string) {
      seedAccount(`${new URL(serverUrl).hostname}:${org}`, token);
    },

    saveToken(serverUrl: string, token: string) {
      seedAccount(generateKeychainAccount(serverUrl), token);
      return Promise.resolve();
    },

    accounts() {
      return readStore().tokens;
    },

    setup() {
      testDir = join(tmpdir(), `keychain-test-${crypto.randomUUID()}`);
      mkdirSync(testDir, { recursive: true });

      savedKeychainFile = process.env.SONARQUBE_CLI_KEYCHAIN_FILE;
      process.env.SONARQUBE_CLI_KEYCHAIN_FILE = join(testDir, 'keychain.json');

      clearSecretCache();
    },

    teardown() {
      rmSync(testDir, { recursive: true, force: true });

      if (savedKeychainFile === undefined) {
        delete process.env.SONARQUBE_CLI_KEYCHAIN_FILE;
      } else {
        process.env.SONARQUBE_CLI_KEYCHAIN_FILE = savedKeychainFile;
      }

      clearSecretCache();
    },
  };
}
