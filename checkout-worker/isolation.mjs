// Populate only through a reviewed staging change after merchant delivery tests.
// Runtime variables alone must never grant access to a Firebase project.
export const approvedStaging = null;

export function matchesStage(env, stage = approvedStaging) {
  return !!stage && !!stage.project && stage.project !== 'klick-executive-collection'
    && stage.project === env.FIREBASE_PROJECT_ID && stage.origin === env.CHECKOUT_STOREFRONT_ORIGIN
    && !!stage.writer && !!stage.verifier && stage.writer !== stage.verifier
    && stage.writer === env.CHECKOUT_WRITER_UID && stage.verifier === env.CHECKOUT_VERIFIER_UID
    && !!env.FIREBASE_API_KEY && !!env.FIREBASE_CHECKOUT_WRITER_EMAIL && !!env.FIREBASE_CHECKOUT_WRITER_PASSWORD
    && !!env.FIREBASE_CHECKOUT_VERIFIER_EMAIL && !!env.FIREBASE_CHECKOUT_VERIFIER_PASSWORD
    && ['legacy','timestamped'].includes(stage.contract)
    && (env.PAYSTACK_ALLOW_LEGACY_SIGNATURE === 'true') === (stage.contract === 'legacy')
    && (env.PAYSTACK_TIMESTAMPED_SIGNATURE_CONFIRMED === 'true') === (stage.contract === 'timestamped')
    && !!env.CHECKOUT_LIMIT?.limit && !!env.CHECKOUT_GLOBAL_LIMIT?.limit;
}

export function checkIdentity(token, project, uid) {
  const claims = JSON.parse(atob(token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')));
  if (!uid || claims.sub !== uid || claims.aud !== project || claims.iss !== 'https://securetoken.google.com/' + project)
    throw new Error('Unexpected staging identity');
  // Firestore verifies the token signature and the current role on each request.
}
