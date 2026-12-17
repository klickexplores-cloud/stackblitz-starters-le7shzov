// Offline review aid. Read the isolated build environment, never write approval.
import { stagingPin } from '../src/lib/environment.ts';

try {
  console.log(JSON.stringify(await stagingPin(process.env), null, 2));
} catch {
  console.error('Invalid staging configuration. See docs/FIREBASE-STAGING.md.');
  process.exitCode = 1;
}
