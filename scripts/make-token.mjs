#!/usr/bin/env node
// Prints a fresh 128-bit capability token (base64url, 22 chars) for the private share URL.
import { randomBytes } from 'node:crypto';
const token = randomBytes(16).toString('base64url');
console.log(`\n  SHARE_TOKEN=${token}\n`);
console.log('  Save it as a GitHub Actions secret (recommended for public repos):');
console.log(`    gh secret set SHARE_TOKEN --body "${token}"\n`);
console.log('  Your album will live at  https://<user>.github.io/<repo>/g/' + token + '/\n');
