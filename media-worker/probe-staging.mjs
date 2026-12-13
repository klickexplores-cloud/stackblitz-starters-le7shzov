import { CloudinaryImages } from './cloudinary.mjs';
import { verifyPrivateDelivery } from './private-proof.mjs';

if (process.env.MEDIA_ENVIRONMENT !== 'staging' || !process.env.CLOUDINARY_PROBE_PUBLIC_ID) {
  throw new Error('Set MEDIA_ENVIRONMENT=staging and provide the public ID of a synthetic authenticated fixture.');
}
const provider = new CloudinaryImages(process.env);
const proof = await verifyPrivateDelivery(process.env, provider, process.env.CLOUDINARY_PROBE_PUBLIC_ID);
console.log('Private original and transformed delivery verified in staging. Set the following value as a Worker secret.');
console.log('CLOUDINARY_PRIVATE_PROOF=' + proof);
