import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { isEmail, sanitize } from '../lib/format';

export async function subscribeToNewsletter(rawEmail: string): Promise<void> {
  const email = sanitize(rawEmail).toLowerCase();
  if (!isEmail(email)) throw new Error('Please enter a valid email address.');
  if (!db) throw new Error('Newsletter sign-up is not connected yet (Firebase is not configured).');
  // Rules allow public *create* only (never read/update/delete) and validate the shape server-side.
  await addDoc(collection(db, 'subscribers'), { email, source: 'website', createdAt: serverTimestamp() });
}
