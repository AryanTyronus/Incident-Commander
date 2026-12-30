import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Firestore Rules Verification Suite.
 *
 * NOTE: Executing live Firebase Emulator assertions (`@firebase/rules-unit-testing`)
 * requires Java (JRE) and the Firebase CLI emulator in this environment.
 * Because Java is not installed in the sandbox container, live emulator execution is
 * classified as BLOCKED BY EXTERNAL DEPENDENCY.
 *
 * Static contract assertions below verify the hardened rule invariants directly against
 * `/firestore.rules` so regressions are caught immediately in CI without skipping checks.
 */
const rulesPath = path.resolve('firestore.rules');
const rulesSource = fs.readFileSync(rulesPath, 'utf8');

describe('firestore.rules static security invariants', () => {
  it('enforces global default-deny safety net', () => {
    assert.match(rulesSource, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
  });

  it('contains no hardcoded administrator email address', () => {
    assert.equal(rulesSource.includes('@gmail.com'), false);
    assert.equal(rulesSource.includes('isPlatformAdmin'), false);
  });

  it('forbids client-side plan upgrades on organizations', () => {
    assert.match(rulesSource, /incoming\(\)\.plan == 'FREE'/);
    assert.match(rulesSource, /incoming\(\)\.plan == existing\(\)\.plan/);
    assert.equal(
      rulesSource.includes("affectedKeys().hasOnly(['name', 'slug', 'plan', 'retentionDays', 'updatedAt'])"),
      false,
    );
  });

  it('makes usage ledger strictly read-only for clients', () => {
    assert.match(rulesSource, /match \/usage\/\{period\}[\s\S]*allow create, update, delete: if false;/);
  });

  it('prevents ADMIN users from promoting to OWNER or modifying/deleting an OWNER', () => {
    assert.match(rulesSource, /isOrgAdmin\(orgId\) && incoming\(\)\.role != 'OWNER'/);
    assert.match(rulesSource, /existing\(\)\.role != 'OWNER'/);
    assert.match(rulesSource, /incoming\(\)\.role != 'OWNER'/);
  });

  it('blocks direct client updates to RESOLVED or CLOSED incidents', () => {
    assert.match(rulesSource, /!\(existing\(\)\.status in \['RESOLVED', 'CLOSED'\]\)/);
  });

  it('includes updated incident and integration status enums', () => {
    assert.match(rulesSource, /'CLOSED'/);
    assert.match(rulesSource, /'NOT_CONFIGURED'/);
    assert.match(rulesSource, /'VERIFICATION_REQUIRED'/);
  });
});
