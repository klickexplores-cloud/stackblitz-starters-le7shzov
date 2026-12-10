/**
 * DEMO-ONLY placeholder artwork so the storefront can be reviewed before real photography is uploaded.
 * None of this ships to production data: real images live in Cloudinary and are referenced via the `media` collection.
 */
const GLYPHS: Record<string, string> = {
  suits: 'M300 190 L400 270 L500 190 L650 250 L700 720 L600 730 L590 440 L570 840 L230 840 L210 440 L200 730 L100 720 L150 250 Z',
  blazers: 'M310 200 L400 280 L490 200 L640 260 L680 700 L590 710 L580 450 L560 800 L240 800 L220 450 L210 710 L120 700 L160 260 Z',
  shirts: 'M320 180 L400 250 L480 180 L640 250 L690 520 L600 540 L590 480 L580 820 L220 820 L210 480 L200 540 L110 520 L160 250 Z',
  trousers: 'M270 160 H530 L580 860 H430 L400 380 L370 860 H220 Z',
  waistcoats: 'M280 200 L400 330 L520 200 L580 260 L570 800 L230 800 L220 260 Z',
  shoes: 'M130 640 C280 620 360 540 430 560 C520 590 650 580 680 660 L680 730 H130 Z',
  ties: 'M380 170 H420 L445 270 L480 720 L400 850 L320 720 L355 270 Z',
  'pocket-squares': 'M400 280 L620 500 L400 720 L180 500 Z',
  belts: 'M110 470 H690 V540 H110 Z M360 440 H440 V570 H360 Z',
  accessories: 'M400 300 m-150 0 a150 150 0 1 0 300 0 a150 150 0 1 0 -300 0',
};

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const enc = (svg: string) => 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);

export function productShot(cat: string, colour: string, label: string): string {
  const g = GLYPHS[cat] ?? GLYPHS.accessories;
  return enc(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 1000"><rect width="800" height="1000" fill="#F5F5F5"/><path d="${g}" fill="${colour}"/><text x="400" y="960" text-anchor="middle" font-family="Inter,Arial" font-size="20" letter-spacing="4" fill="#9a9a9a">DEMO IMAGE · ${esc(label.toUpperCase())}</text></svg>`);
}

export function editorialShot(cat: string, colour: string, label: string, w = 1000, h = 1250): string {
  const g = GLYPHS[cat] ?? GLYPHS.suits;
  return enc(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 1000" preserveAspectRatio="xMidYMid slice" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2a2a"/><stop offset="1" stop-color="#0d0d0d"/></linearGradient></defs><rect width="800" height="1000" fill="url(#g)"/><path d="${g}" fill="${colour}" transform="translate(40 60) scale(.9)"/><text x="400" y="960" text-anchor="middle" font-family="Inter,Arial" font-size="20" letter-spacing="4" fill="#777">DEMO IMAGE · ${esc(label.toUpperCase())}</text></svg>`);
}

export function wideShot(colour: string, label: string): string {
  return enc(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 700" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${colour}"/><stop offset="1" stop-color="#171717"/></linearGradient></defs><rect width="1600" height="700" fill="url(#g)"/><text x="800" y="670" text-anchor="middle" font-family="Inter,Arial" font-size="20" letter-spacing="4" fill="#cfc3ae">DEMO IMAGE · ${esc(label.toUpperCase())}</text></svg>`);
}
