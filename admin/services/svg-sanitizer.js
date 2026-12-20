/**
 * Floor-plan cleaner for the Map Editor (#205).
 *
 * A twin of the Primo add-on's cleaner (TAU_customModule:
 * cenlib-map/services/svg-sanitizer.ts): same allow-list of elements, same
 * attribute rule. The Map Editor draws only what this returns, so it shows a
 * floor plan the way patrons see it. The server applies the same rule before
 * saving (lambda/shared/svg-safety.mjs); the two are held together by
 * admin/__tests__/svg-sanitizer-parity.test.js.
 *
 * One deliberate addition, matching the server: a file with a DOCTYPE or
 * ENTITY declaration is not drawn at all (returns null).
 *
 * Returns { markup, removed, root } or null when the input is not a well-formed SVG
 * document. Callers treat null like a failed download.
 */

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

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const CDATA_SECTION_NODE = 4;
const PROCESSING_INSTRUCTION_NODE = 7;
const NOT_XML_CHAR = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;

/**
 * @param {string} source
 * @returns {{ markup: string, removed: number } | null}
 */
export function sanitizeSvgMarkup(source) {
  if (typeof source !== 'string' || DECLARATION.test(source)) return null;
  // A character XML 1.0 forbids: browsers refuse the file (fifth code review).
  if (NOT_XML_CHAR.test(source)) return null;
  if (hasUnreadableMarkup(source.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, ''))) return null;
  let doc;
  try {
    // A leading byte-order mark is harmless (browsers drop it when reading a
    // file); strip it as the server check does.
    const text = typeof source === 'string' ? source.replace(/^\uFEFF/, '') : source;
    doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  } catch {
    return null;
  }
  const root = doc && doc.documentElement;
  if (
    !root ||
    doc.doctype ||
    root.localName !== 'svg' ||
    root.namespaceURI !== SVG_NS ||
    doc.getElementsByTagName('parsererror').length > 0
  ) {
    return null;
  }

  let removed = 0;
  // A processing instruction other than the XML declaration counts as removed,
  // as the server refuses it (third code review of PR 279).
  const isCountedInstruction = (node) =>
    node.nodeType === PROCESSING_INSTRUCTION_NODE && String(node.target || '').toLowerCase() !== 'xml';
  const walk = (el) => {
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === ELEMENT_NODE) {
        if (!isAllowedElement(node)) {
          node.parentNode.removeChild(node);
          removed++;
          continue;
        }
        removed += cleanAttributes(node);
        walk(node);
      } else if (node.nodeType !== TEXT_NODE) {
        // Comments: inert, dropped without counting. Instructions and CDATA
        // sections: counted, as the server refuses them (fifth code review).
        if (isCountedInstruction(node) || node.nodeType === CDATA_SECTION_NODE) removed++;
        node.parentNode.removeChild(node);
      }
    }
  };

  // Instructions before the map element are not part of what is drawn, but
  // the server refuses them, so they count too.
  for (const node of Array.from(doc.childNodes)) {
    if (isCountedInstruction(node)) removed++;
  }
  removed += cleanAttributes(root);
  walk(root);

  // root: the cleaned map as parsed, for inserting without re-reading it as
  // web-page markup (fourth code review of PR 279).
  return { markup: new XMLSerializer().serializeToString(root), removed, root };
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

function cleanAttributes(el) {
  let removed = 0;
  for (const attr of Array.from(el.attributes)) {
    if (!isSafeAttribute(attr)) {
      el.removeAttributeNode(attr);
      removed++;
    }
  }
  return removed;
}

function isSafeAttribute(attr) {
  const name = attr.localName.toLowerCase();
  const value = attr.value;
  const compact = attr.value.replace(/[\u0000- ]+/g, '').toLowerCase();

  if (name.startsWith('on')) return false;
  if (compact.includes('javascript:') || compact.includes('vbscript:')) return false;
  // A picture inside <desc> or <title> is re-read as a web-page <img> on the
  // patron map, where src and srcset load addresses (fourth code review).
  if (name === 'srcset') return false;
  if (name === 'href' || name === 'src') return SAFE_HREF.test(attr.value.trim());
  if (EXTERNAL_URL.test(attr.value)) return false;
  // Ways to load an outside address without the literal text url( (third
  // code review of PR 279): a CSS backslash escape, image-set(...). Only on
  // attributes without a namespace, the ones that carry styling: Inkscape's
  // own attributes hold Windows paths such as C:\\Users\\... (fourth review).
  if (!attr.namespaceURI && (value.includes('\\') || compact.includes('image-set('))) return false;
  if (name === 'style' && (compact.includes('@import') || compact.includes('expression('))) return false;
  return true;
}
