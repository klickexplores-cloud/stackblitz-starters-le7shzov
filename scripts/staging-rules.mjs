import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// Review every shared policy change before deriving the private variant.
export function privateRules(source) {
  const base = source.replaceAll('\r\n','\n');
  const publicRead = "allow read: if isStorefrontCollection(collectionName) && resource.data.status == 'published';";
  if (createHash('sha256').update(base).digest('hex') !==
      '16b3053c7da192719330380de9b3059f02af5ca2319d83619c585a8c95802a03' ||
      base.split(publicRead).length !== 2) {
    throw new Error('Shared policy changed. Review staging access before updating the rules digest.');
  }
  // The separate administrator grant remains unchanged.
  return '// PRIVATE STAGING ONLY\n' + base.replace(publicRead, `allow read: if isStorefrontCollection(collectionName)
        && request.auth != null && resource.data.status == 'published'
        && exists(/databases/$(database)/documents/staging_testers/$(request.auth.uid))
        && get(/databases/$(database)/documents/staging_testers/$(request.auth.uid)).data.get('enabled', false) == true;`)
    .replace('    match /administrators/{uid}', `    match /staging_testers/{uid} {
      allow get: if request.auth != null && request.auth.uid == uid;
    }

    match /administrators/{uid}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(privateRules(await readFile(new URL('../firestore.rules', import.meta.url), 'utf8')));
}
