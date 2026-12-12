import { doc, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';

// Keep this restricted, path-safe address format in sync with the Firestore rules.
const newsletterEmail = /^[a-z0-9!#$%&'*+=?^_`{|}~-]+([.][a-z0-9!#$%&'*+=?^_`{|}~-]+)*@[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*[.][a-z]{2,63}$/;

export async function subscribeToNewsletter(rawEmail: string): Promise<void> {
  const email = rawEmail.trim().toLowerCase();
  if (email.length > 254 || email.indexOf('@') > 64 || !newsletterEmail.test(email)) {
    throw new Error('Please enter a valid email address.');
  }
  if (!db) throw new Error('Newsletter sign-up is not connected yet.');

  try {
    await setDoc(doc(db, 'subscribers', email), { email, source: 'website' }, { merge: true });
  } catch {
    throw new Error('We couldn’t save your subscription. Please try again.');
  }
}
