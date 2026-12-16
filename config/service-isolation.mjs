// Separate reviewed pins per service. Checkout retains its own independent
// approval in checkout-worker/isolation.mjs. No runtime switch grants approval.
const approved = Object.freeze({ newsletter: null, media: null });

export function serviceApproved(service, env) {
  const pin = approved[service];
  if (!pin || !env || env.KLICK_ENV !== 'staging' || !pin.project ||
      pin.project === 'klick-executive-collection' || pin.project.startsWith('demo-') ||
      !pin.origin?.startsWith('https://') || !pin.writer || !pin.apiKey ||
      env.FIREBASE_PROJECT_ID !== pin.project || env.FIREBASE_API_KEY !== pin.apiKey) return false;
  if (service === 'newsletter') {
    return env.STOREFRONT_ORIGIN === pin.origin && env.FIREBASE_WRITER_EMAIL === pin.writer;
  }
  return service === 'media' && env.MEDIA_ENVIRONMENT === 'staging' &&
    env.MEDIA_ALLOWED_ORIGINS === pin.origin && env.FIREBASE_MEDIA_WRITER_EMAIL === pin.writer &&
    !!pin.cloud && env.CLOUDINARY_CLOUD_NAME === pin.cloud &&
    !!pin.prefix && env.CLOUDINARY_MEDIA_PREFIX === pin.prefix &&
    !!pin.deployment && env.MEDIA_WORKER_DEPLOYMENT === pin.deployment;
}
