/**
 * @jest-environment jsdom
 *
 * #205: when the server refuses a map file on Map Files, the reason is shown in
 * plain Hebrew and English, never a generic "upload failed". Covers the direct
 * "Upload New Map", the direct branch of Replace, and map replacement (staging).
 * Boundary: the server's reply (mocked fetch) -> the message the user sees.
 */
import { jest } from '@jest/globals';
import { readFileSync } from 'fs';

const en = JSON.parse(readFileSync(new URL('../i18n/en.json', import.meta.url), 'utf8'));
const he = JSON.parse(readFileSync(new URL('../i18n/he.json', import.meta.url), 'utf8'));

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><rect id="CB_0"/></svg>';
function makeFile(name) {
  const f = new File([SVG], name, { type: 'image/svg+xml' });
  f.text = async () => SVG;
  f.arrayBuffer = async () => {
    const buf = Buffer.from(SVG, 'utf-8');
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  };
  return f;
}

const UNSAFE = {
  success: false,
  error: 'The map file contains content that is not allowed in a floor plan',
  code: 'UNSAFE_SVG',
  problems: [
    { code: 'ELEMENT', detail: 'script' },
    { code: 'ATTRIBUTE', detail: 'image/href' },
  ],
};
const LIVE = { success: false, error: 'floor_1.svg is a live floor plan: use map replacement to change it', code: 'LIVE_FLOOR_PLAN' };

let refusal;
function mockServer() {
  global.fetch = jest.fn().mockImplementation(async (url, opts = {}) => {
    const isWrite = opts.method === 'POST';
    if (isWrite && (url.endsWith('/api/svg') || url.includes('/api/staging/upload'))) {
      return { ok: false, status: 400, json: async () => refusal };
    }
    return { ok: true, json: async () => ({ success: true, files: [] }) };
  });
}

async function load(staging) {
  jest.resetModules();
  document.body.innerHTML = '<div id="svg-manager"></div><div id="toast-container"></div>';
  if (staging) window.__USE_STAGING_FLOW__ = true; else delete window.__USE_STAGING_FLOW__;
  mockServer();
  const mod = await import('../components/svg-manager.js');
  const i18n = (await import('../i18n.js?v=5')).default;
  i18n.translations = { he, en };
  return { mod, i18n };
}

beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => { console.error.mockRestore(); delete window.__USE_STAGING_FLOW__; });

const toastText = () => document.getElementById('toast-container').textContent;

const ROUTES = {
  'Upload New Map': { staging: false, run: (mod) => mod.__test.uploadFile(makeFile('legend.svg')) },
  'Replace (direct)': { staging: false, run: (mod) => mod.__test.replaceFile('legend.svg', makeFile('x.svg')) },
  'Replace (map replacement)': { staging: true, run: (mod) => mod.__test.replaceFile('floor_1.svg', makeFile('x.svg')) },
};

for (const [locale, bundle] of [['en', en], ['he', he]]) {
  const r = bundle.svg.refused || {};
  for (const [route, { staging, run }] of Object.entries(ROUTES)) {
    test(`${locale}: ${route} refused as UNSAFE_SVG shows the problems in plain words`, async () => {
      expect(r.unsafe && r.script && r.link).toBeTruthy();
      const { mod, i18n } = await load(staging);
      i18n.locale = locale;
      refusal = UNSAFE;
      await run(mod);
      const text = toastText();
      expect(text).toContain(r.unsafe);
      expect(text).toContain(r.script);
      expect(text).toContain(r.link);
      expect(text).not.toContain('HTTP error');
    });
  }

  test(`${locale}: Upload New Map with a live floor-plan name says to use Replace`, async () => {
    expect(r.liveFloorPlan).toBeTruthy();
    const { mod, i18n } = await load(false);
    i18n.locale = locale;
    refusal = LIVE;
    await run(mod);
    expect(toastText()).toContain(r.liveFloorPlan);
  });
}

function run(mod) { return mod.__test.uploadFile(makeFile('floor_1.svg')); }

// Code review of PR 279: a refused publish (a staged map that is not safe)
// names the file and the reasons in plain words, in both languages.
for (const [locale, bundle] of [['en', en], ['he', he]]) {
  const r = bundle.svg.refused || {};
  test(`${locale}: a refused publish names the staged file and the reasons`, async () => {
    expect(r.unsafe && r.script && r.inFiles).toBeTruthy();
    const { mod, i18n } = await load(true);
    i18n.locale = locale;
    const text = mod.__test.promoteFailureMessage({
      error: 'A staged map file contains content that is not allowed in a floor plan',
      code: 'UNSAFE_SVG',
      files: ['maps/floor_1.svg'],
      problems: [{ code: 'ELEMENT', detail: 'script' }],
    });
    expect(text).toContain(r.unsafe);
    expect(text).toContain(r.script);
    expect(text).toContain('floor_1.svg');
    expect(text).not.toContain('A staged map file contains');
  });
}

// Third code review of PR 279: a style-sheet instruction (<?xml-stylesheet?>)
// is described as a style sheet, not as an unknown part.
for (const [locale, bundle] of [['en', en], ['he', he]]) {
  const r = bundle.svg.refused || {};
  test(`${locale}: a style-sheet instruction is described as a style sheet`, async () => {
    expect(r.style).toBeTruthy();
    const { mod, i18n } = await load(true);
    i18n.locale = locale;
    const text = mod.__test.promoteFailureMessage({
      code: 'UNSAFE_SVG',
      files: ['maps/floor_1.svg'],
      problems: [{ code: 'ELEMENT', detail: 'xml-stylesheet' }],
    });
    expect(text).toContain(r.style);
  });
}
