import { serviceApproved } from '../config/service-isolation.mjs';
import { CloudinaryImages } from './cloudinary.mjs';
import { verifyPrivateDelivery } from './private-proof.mjs';

if (!serviceApproved('media', process.env)) throw new Error('Media staging has not been approved.');
if (process.env.MEDIA_ENVIRONMENT !== 'staging' || !process.env.CLOUDINARY_PROBE_PUBLIC_ID) {
  throw new Error('Set MEDIA_ENVIRONMENT=staging and provide the public ID of a synthetic authenticated fixture.');
}
if (process.env.MEDIA_REVIEW_CHECKLIST !== 'verified-for-this-deployment') {
  throw new Error('Complete the documented cache, old URL and role-revocation checks for this deployment before issuing proof.');
}
const provider = new CloudinaryImages(process.env);
const proof = await verifyPrivateDelivery(process.env, provider, process.env.CLOUDINARY_PROBE_PUBLIC_ID);
console.log('The staging delivery probe passed for the configured deployment. Set the following value as a Worker secret.');
console.log('CLOUDINARY_PRIVATE_PROOF=' + proof);
