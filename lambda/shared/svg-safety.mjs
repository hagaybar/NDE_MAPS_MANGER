/**
 * Floor-plan safety rule (#205).
 *
 * The Primo add-on cleans every floor plan before showing it to patrons
 * (TAU_customModule: cenlib-map/services/svg-sanitizer.ts). This file applies
 * the SAME rule on the server, before a floor plan is saved or published:
 * anything that cleaner would remove or reject is reported here as a problem,
 * so a file is either accepted unchanged or refused with the reasons.
 *
 * Kept in step with the add-on's allow-list and attribute rule, and with the
 * admin twin `admin/services/svg-sanitizer.js` (parity test:
 * admin/__tests__/svg-sanitizer-parity.test.js).
 *
 * One deliberate addition: any DOCTYPE or ENTITY declaration is refused before
 * parsing, so entity definitions are never expanded. None of the live floor
 * plans has one.
 */
import { DOMParser } from '@xmldom/xmldom';

const SVG_NS = 'http://www.w3.org/2000/svg';

const EDITOR_NAMESPACES = new Set([
  'http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd',
  'http://www.inkscape.org/namespaces/inkscape',
]);
// Inkscape writes more editor data than namedview: guides, grids, pages, 3D
// boxes, path effects. None of it is drawn and none of it can run, so these
// known editor parts are accepted (third code review of PR 279); the patron
// map drops all but namedview, which changes nothing a patron sees. Only
// these names: a free name could be re-read as web-page markup, such as an
// <iframe> declared in the Inkscape namespace (fourth code review).
const EDITOR_ELEMENTS = new Set(['namedview', 'guide', 'grid', 'page', 'perspective', 'path-effect']);

const ELEMENTS = new Set([
  'svg', 'g', 'defs', 'symbol', 'use', 'title', 'desc',
  'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path',
  'text', 'tspan', 'textPath', 'image',
  'pattern', 'clipPath', 'mask', 'marker', 'linearGradient', 'radialGradient', 'stop',
  'filter', 'feBlend', 'feColorMatrix', 'feComponentTransfer', 'feComposite',
  'feConvolveMatrix', 'feDiffuseLighting', 'feDisplacementMap', 'feDistantLight',
  'feDropShadow', 'feFlood', 'feFuncA', 'feFuncB', 'feFuncG', 'feFuncR', 'feGaussianBlur',
  'feImage', 'feMerge', 'feMergeNode', 'feMorphology', 'feOffset', 'fePointLight',
  'feSpecularLighting', 'feSpotLight', 'feTile', 'feTurbulence',
]);

const SAFE_HREF = /^(#[\w.:-]+|data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=\s]*)$/i;
// url(...) that is not a same-document #fragment reference. Exactly the
// patron map's rule, which also refuses a QUOTED url('#p'): accepting it here
// would let a map through that patrons see without that fill (third code
// review of PR 279). To be relaxed in both places together.
const EXTERNAL_URL = /url\(\s*['"]?\s*(?!#)/i;
const DECLARATION = /<!\s*(DOCTYPE|ENTITY)/i;

export const MAX_PROBLEMS = 20;

/**
 * @param {string} source  the SVG file as text
 * @returns {Array<{code: 'NOT_SVG'|'DOCTYPE'|'ELEMENT'|'ATTRIBUTE', detail: string}>}
 *   empty when the file is safe (the add-on would show it unchanged)
 */
// A character XML 1.0 forbids (most control characters, U+FFFE, U+FFFF):
// browsers refuse the whole file, xmldom does not (fifth code review of PR 279).
const NOT_XML_CHAR = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
const BARE_AMPERSAND = /&(?!(?:[A-Za-z_][\w.-]*|#[0-9]+|#x[0-9A-Fa-f]+);)/;

export function findSvgSafetyProblems(source) {
  // A leading byte-order mark (saved by some Windows editors) is harmless:
  // browsers drop it when they read the file.
  if (typeof source === 'string') source = source.replace(/^\uFEFF/, '');
  if (typeof source !== 'string' || source.trim() === '') {
    return [{ code: 'NOT_SVG', detail: 'empty file' }];
  }
  // Refuse before parsing: entity definitions must never be expanded.
  if (DECLARATION.test(source)) {
    return [{ code: 'DOCTYPE', detail: 'document type or entity declaration' }];
  }

  // A bare "&" (not starting a character or entity reference) makes the file
  // unreadable for browsers, but xmldom does not report it (code review of
  // PR 279). Comments and CDATA sections may hold a bare "&" legitimately.
  const outsideCommentsAndCdata = source.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  if (NOT_XML_CHAR.test(source)) {
    return [{ code: 'NOT_SVG', detail: 'not a well-formed SVG file' }];
  }
  if (BARE_AMPERSAND.test(outsideCommentsAndCdata) || hasUnreadableMarkup(outsideCommentsAndCdata)) {
    return [{ code: 'NOT_SVG', detail: 'not a well-formed SVG file' }];
  }

  // Plain XML parsing, as the browser does: xmldom's SVG mode would assume the
  // SVG namespace for a file that does not declare it, which the add-on refuses.
  let doc;
  let parseFailed = false;
  try {
    doc = new DOMParser({
      // Any parse report fails the file, warnings included: xmldom reports some
      // malformed XML (an unquoted attribute, a bare &) only as a warning, and
      // browsers refuse such files, so the map would not show.
      onError: () => { parseFailed = true; },
    }).parseFromString(source, 'application/xml');
  } catch {
    parseFailed = true;
  }
  const root = doc && doc.documentElement;
  if (parseFailed || !root || root.localName !== 'svg' || root.namespaceURI !== SVG_NS) {
    return [{ code: 'NOT_SVG', detail: 'not a well-formed SVG file' }];
  }
  if (doc.doctype) {
    return [{ code: 'DOCTYPE', detail: 'document type or entity declaration' }];
  }

  const problems = [];
  const seen = new Set();
  const add = (code, detail) => {
    const key = `${code}|${detail}`;
    if (seen.has(key) || problems.length >= MAX_PROBLEMS) return;
    seen.add(key);
    problems.push({ code, detail });
  };

  const checkAttributes = (el) => {
    const attrs = el.attributes;
    for (let i = 0; i < attrs.length; i++) {
      const attr = attrs[i];
      if (!isSafeAttribute(attr)) add('ATTRIBUTE', `${el.localName}/${attr.localName || attr.name}`);
    }
  };

  // A processing instruction such as <?xml-stylesheet ...?> can make a browser
  // load an outside style sheet when the file is opened directly. Only the
  // XML declaration is accepted (third code review of PR 279).
  const checkInstruction = (node) => {
    const target = String(node.target || node.nodeName || '');
    if (target.toLowerCase() !== 'xml') add('ELEMENT', target);
  };

  const walk = (el) => {
    for (let node = el.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === 7) { checkInstruction(node); continue; }
      // A CDATA section is written back out as is, and the patron map re-reads
      // the cleaned map as web-page markup, where it can open real web-page
      // content (fifth code review of PR 279). The live maps have none.
      if (node.nodeType === 4) { add('ELEMENT', 'CDATA'); continue; }
      if (node.nodeType !== 1) continue; // text, comments: no problem
      if (!isAllowedElement(node)) {
        add('ELEMENT', node.localName || node.nodeName);
        continue; // the add-on drops the whole subtree
      }
      checkAttributes(node);
      walk(node);
    }
  };

  for (let node = doc.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 7) checkInstruction(node);
  }
  checkAttributes(root);
  walk(root);
  return problems;
}

// A file browsers refuse although the parser here may not (sixth code review
// of PR 279): a character reference to a character XML forbids (&#1;,
// &#xFFFE;, half a surrogate pair), or "]]>" outside a CDATA section.
// Comments and CDATA sections are taken out before calling.
function hasUnreadableMarkup(outsideCommentsAndCdata) {
  if (outsideCommentsAndCdata.includes(']]>')) return true;
  const refs = /&#(?:x([0-9A-Fa-f]+)|([0-9]+));/g;
  let m;
  while ((m = refs.exec(outsideCommentsAndCdata))) {
    const cp = m[1] !== undefined ? parseInt(m[1], 16) : parseInt(m[2], 10);
    const legal = cp === 0x9 || cp === 0xA || cp === 0xD
      || (cp >= 0x20 && cp <= 0xD7FF) || (cp >= 0xE000 && cp <= 0xFFFD)
      || (cp >= 0x10000 && cp <= 0x10FFFF);
    if (!legal) return true;
  }
  return false;
}

function isAllowedElement(el) {
  if (el.namespaceURI === SVG_NS) return ELEMENTS.has(el.localName);
  return EDITOR_NAMESPACES.has(el.namespaceURI || '') && EDITOR_ELEMENTS.has(el.localName);
}

function isSafeAttribute(attr) {
  const name = String(attr.localName || attr.name).toLowerCase();
  const value = String(attr.value ?? '');
  const compact = value.replace(/[\u0000- ]+/g, '').toLowerCase();

  if (name.startsWith('on')) return false;
  if (compact.includes('javascript:') || compact.includes('vbscript:')) return false;
  // A picture inside <desc> or <title> is re-read as a web-page <img> on the
  // patron map, where src and srcset load addresses (fourth code review).
  if (name === 'srcset') return false;
  if (name === 'href' || name === 'src') return SAFE_HREF.test(value.trim());
  if (EXTERNAL_URL.test(value)) return false;
  // Ways to load an outside address without the literal text url( (third
  // code review of PR 279): a CSS backslash escape, image-set(...). Only on
  // attributes without a namespace, the ones that carry styling: Inkscape's
  // own attributes hold Windows paths such as C:\\Users\\... (fourth review).
  if (!attr.namespaceURI && (value.includes('\\') || compact.includes('image-set('))) return false;
  // Written as a pattern, not the quoted text, so the deploy tool's package
  // check does not read it as an import of a package called ") || ...".
  if (name === 'style' && /@import|expression\(/.test(compact)) return false;
  return true;
}
