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

import { describe, expect, it } from 'bun:test';

import { profileNameFor, uniqueProfileName } from '@/core/state/profile-name.ts';

describe('profileNameFor', () => {
  it.each([
    [
      'https://sonarqube.tools.internal.teparak.dev',
      undefined,
      'sonarqube.tools.internal.teparak.dev',
    ],
    [
      'https://sonarqube.tools.internal.teparak.dev/',
      undefined,
      'sonarqube.tools.internal.teparak.dev',
    ],
    ['http://sonar.local:9000', undefined, 'sonar.local-9000'],
    ['https://sonar.local:443/sonarqube', undefined, 'sonar.local'],
    ['https://Sonar.Company.COM/qube', undefined, 'sonar.company.com'],
    ['https://sonarcloud.io', 'my-org', 'my-org.sonarcloud.io'],
    ['https://sonarqube.us', 'My_Org', 'my_org.sonarqube.us'],
    ['https://sonarcloud.io', 'org with spaces', 'org-with-spaces.sonarcloud.io'],
  ])('%s (org %s) -> %s', (url, org, expected) => {
    expect(profileNameFor(url, org)).toBe(expected);
  });

  it('fits the profile name rule', () => {
    const name = profileNameFor(`https://${'a'.repeat(70)}.example.com`);
    expect(name).toHaveLength(64);
    expect(name).toMatch(/^[a-z0-9][a-z0-9._-]{0,63}$/);
  });
});

describe('uniqueProfileName', () => {
  it('suffixes a taken name and stays within 64 characters', () => {
    expect(uniqueProfileName('host', () => false)).toBe('host');
    const taken = new Set(['host', 'host-2']);
    expect(uniqueProfileName('host', (n) => taken.has(n))).toBe('host-3');
    const long = 'a'.repeat(64);
    expect(uniqueProfileName(long, (n) => n === long)).toBe(`${'a'.repeat(62)}-2`);
  });
});
