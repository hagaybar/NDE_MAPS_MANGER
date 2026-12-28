/**
 * Which copy of the staff app this is, and its addresses and login settings
 * (#284, part 1 of #282: the practice copy).
 *
 * The ONLY staff-app file where the live server address, public-map address
 * and login settings are written. A test fails if they appear in any other.
 *
 * The copy is chosen by the exact host name the app was opened at. An address
 * not listed here is not set up: the app shows a plain page saying so and does
 * not start. It never falls back to the live values.
 *
 * A developer's own machine (localhost) uses the live values for now, as it
 * did before (owner, 2026-12-21, option A). It switches to the copy's values
 * in a later piece of #282: the copy's login app does not yet return there.
 */

const LIVE = {
  name: 'live',
  sandbox: false,
  apiEndpoint: 'https://tt3xt4tr09.execute-api.us-east-1.amazonaws.com/prod',
  publicUrl: 'https://d3h8i7y9p8lyw7.cloudfront.net',
  userPoolId: 'us-east-1_g9q5cPhVg',
  clientId: '2m6raenl0h66uvb8se2crnqibu',
  hostedUiDomain: 'https://primo-maps-auth.auth.us-east-1.amazoncognito.com',
  redirectUri: 'https://d3h8i7y9p8lyw7.cloudfront.net/admin/index.html',
};

/** The practice copy, as printed by scripts/sandbox/build-sandbox.sh on 2026-12-22 (#297). */
const SANDBOX = {
  name: 'sandbox',
  sandbox: true,
  apiEndpoint: 'https://cuet88qayf.execute-api.us-east-1.amazonaws.com/prod',
  publicUrl: 'https://d29ni316d51tfx.cloudfront.net',
  userPoolId: 'us-east-1_cDZkm6PO3',
  clientId: '1bpin3ckavbnbjoim2nphvbvpi',
  hostedUiDomain: 'https://primo-maps-sb-auth-d5b878.auth.us-east-1.amazoncognito.com',
  redirectUri: 'https://d29ni316d51tfx.cloudfront.net/admin/index.html',
};

/** Exact host name -> settings. */
const COPIES = {
  'd3h8i7y9p8lyw7.cloudfront.net': LIVE,
  'd29ni316d51tfx.cloudfront.net': SANDBOX,
  localhost: { ...LIVE, redirectUri: 'http://localhost:8080/' },
};

/** The settings for a host name, or null when that address is not set up. */
export function resolveCopy(hostname) {
  return Object.prototype.hasOwnProperty.call(COPIES, hostname) ? COPIES[hostname] : null;
}

const NOT_SET_UP = {
  name: null,
  sandbox: false,
  apiEndpoint: '',
  publicUrl: '',
  userPoolId: '',
  clientId: '',
  hostedUiDomain: '',
  redirectUri: '',
};

const here = typeof window !== 'undefined' ? window.location.hostname : '';
/** This copy's settings. Empty values (never the live ones) when not set up. */
export const environment = resolveCopy(here) || NOT_SET_UP;

/**
 * Run first at start-up. Not set up: replaces the page with a plain notice and
 * returns false (the app must not start). The practice copy: adds the SANDBOX
 * banner and returns true. Live: returns true.
 *
 * The text is in both languages at once because it shows before the language
 * files load.
 */
export function applyEnvironment(doc, copy) {
  if (!copy || !copy.name) {
    doc.body.innerHTML = '';
    const box = doc.createElement('main');
    box.id = 'not-set-up';
    box.style.cssText = 'max-width:40rem;margin:4rem auto;padding:1rem;font:18px/1.6 system-ui,sans-serif';
    const he = doc.createElement('p');
    he.dir = 'rtl';
    he.lang = 'he';
    he.textContent = 'עותק זה של כלי ניהול המפות אינו מוגדר. פנו למנהל המערכת.';
    const en = doc.createElement('p');
    en.dir = 'ltr';
    en.lang = 'en';
    en.textContent = 'This copy of the staff app is not set up. Please contact the system administrator.';
    box.append(he, en);
    doc.body.append(box);
    return false;
  }
  if (copy.sandbox && !doc.getElementById('sandbox-banner')) {
    const banner = doc.createElement('div');
    banner.id = 'sandbox-banner';
    banner.setAttribute('role', 'status');
    banner.style.cssText = 'position:sticky;top:0;z-index:10000;background:#c8371e;color:#fff;'
      + 'text-align:center;font:600 15px/1.4 system-ui,sans-serif;padding:6px 12px';
    banner.textContent = 'סביבת ניסוי · SANDBOX: שינויים כאן אינם מגיעים לקוראים · changes here do not reach patrons';
    doc.body.prepend(banner);
  }
  return true;
}
