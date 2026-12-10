# Klick Executive Collection — Setup

Status: **Phase 2 complete** (storefront). Phases 3–6 (Firebase wiring, Admin CMS, checkout/payments, deploy) are next.
Until Firebase is configured the site runs in **demo mode** with sample data and placeholder images (a banner says so).

## Run locally
```bash
npm install
cp .env.example .env     # then fill in values as you create each account below
npm run dev              # http://localhost:5173
npm run build            # production build → dist/
```

## Accounts you need (all have a free tier)
| Service | Used for | Plan |
|---|---|---|
| Firebase (Auth, Firestore, Hosting) | database, admin login, hosting | **Spark (free)** |
| Cloudinary | all images (upload + delivery) | Free |
| Paystack | Mobile Money / Visa / Mastercard | No monthly fee (per-transaction fees apply) |
| Cloudflare Workers | payment verification + webhook (server-side) | Free |

### 1. Firebase
1. console.firebase.google.com → **Add project** → Build → **Firestore Database** (production mode) and **Authentication → Email/Password**.
2. Project settings → **Your apps → Web app** → copy the config into the six `VITE_FIREBASE_*` variables in `.env`.
3. Do **not** enable Firebase Storage — images use Cloudinary, so you stay on Spark.

### 2. Cloudinary
1. Create a free account; note the **Cloud name** → `VITE_CLOUDINARY_CLOUD_NAME`.
2. Settings → Upload → **Add upload preset** → Signing mode **Unsigned**, restrict allowed formats to jpg/png/webp/avif and set a max file size → `VITE_CLOUDINARY_UPLOAD_PRESET`.

### 3. Paystack
1. Create a Paystack account (Ghana). Use **test keys** first.
2. Put the **public** key (`pk_…`) in `VITE_PAYSTACK_PUBLIC_KEY`.
3. The **secret** key (`sk_…`) must never be placed in this project or any `VITE_` variable — anything prefixed `VITE_` is shipped to every visitor's browser. It goes only into the Cloudflare Worker's encrypted secrets (set up in Phase 5).

## Why a Cloudflare Worker for payments
Paying safely requires server-side code (verify the transaction with Paystack, receive the payment webhook, mark the order *Paid*). Firebase's server-side option (Cloud Functions) requires the paid **Blaze** plan. A Cloudflare Worker does the same job on a free plan, so the project stays at zero fixed cost. The storefront never marks an order paid by itself — only the Worker can, after Paystack confirms.

## Project layout
```
src/
  components/{layout,product,home,common}   UI building blocks
  pages/                                    route-level screens
  context/                                  ContentContext (live Firestore data), CartContext
  services/                                 Firestore source, newsletter
  data/                                     demo seed (used only when Firebase is not configured)
  lib/                                      format, media URLs, WhatsApp links, catalogue filtering
  types/                                    shared TypeScript types
```
Everything shown on the site (products, prices, images, banners, homepage sections, contact details, WhatsApp number, navigation, colours) is read from Firestore through `ContentContext`; components never hold hardcoded content or image URLs.
