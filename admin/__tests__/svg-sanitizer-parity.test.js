/**
 * @jest-environment jsdom
 *
 * #205: the server's floor-plan check (lambda/shared/svg-safety.mjs) and the
 * Map Editor's cleaner (admin/services/svg-sanitizer.js) agree on every sample:
 * the server finds no problem exactly when the cleaner returns a map and
 * removes nothing. Both mirror the Primo add-on's cleaner.
 */
import { readFileSync } from 'fs';
import { findSvgSafetyProblems } from '../../lambda/shared/svg-safety.mjs';
import { sanitizeSvgMarkup } from '../services/svg-sanitizer.js';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const XL = 'xmlns:xlink="http://www.w3.org/1999/xlink"';
const INK = 'xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"';
const SHELF = '<rect id="CB_0" data-map-object="shelf" data-shelf-uid="u1"/>';
const wrap = (inner, rootAttrs = '') => `<svg ${NS} ${XL}${rootAttrs}>${SHELF}${inner}</svg>`;

const SAMPLES = {
  // safe
  'a plain shelf map': [wrap(''), true],
  'a comment': [wrap('<!-- drawn in Inkscape -->'), true],
  'Inkscape editor metadata': [`<svg ${NS} ${INK} inkscape:version="1.4">${SHELF}<sodipodi:namedview id="nv" inkscape:zoom="1"/></svg>`, true],
  'an embedded picture': [wrap('<image xlink:href="data:image/png;base64,iVBORw0KGgo="/>'), true],
  'a link to a shape in the same file': [wrap('<use xlink:href="#CB_0"/>'), true],
  'a same-file url(#...) fill': [wrap('<defs><pattern id="p"/></defs><rect fill="url(#p)" style="fill:url(#p)"/>'), true],
  // The patron map still removes a QUOTED url('#p'), so it is refused here
  // until the patron map's rule changes (third code review of PR 279).
  'a quoted same-file url(\'#...\')': [wrap('<rect fill="url(\'#p\')"/>'), false],
  'a double-quoted, spaced same-file url( "#...")': [wrap('<rect style="fill:url( &quot;#p&quot; )"/>'), false],
  'gradients, filters and text': [wrap('<defs><linearGradient id="g"><stop/></linearGradient><filter id="f"><feGaussianBlur/></filter></defs><text>A<tspan>1</tspan></text>'), true],
  // forbidden
  'a script element': [wrap('<script>1</script>'), false],
  'embedded web content': [wrap('<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>'), false],
  'a link element': [wrap('<a href="#CB_0"><rect/></a>'), false],
  'a style element': [wrap('<style>rect{}</style>'), false],
  'an animation': [wrap('<set attributeName="fill" to="red"/>'), false],
  'an onload attribute': [wrap('', ' onload="x()"'), false],
  'an onclick on a shelf': [wrap('<rect id="X" onclick="x()"/>'), false],
  'a javascript: href': [wrap('<use xlink:href="javascript:x()"/>'), false],
  'a javascript: address split by a tab': [wrap('<image href="java\tscript:x()"/>'), false],
  'an external href': [wrap('<image href="https://example.org/a.png"/>'), false],
  'an external url(...) in style': [wrap('<rect style="fill:url(https://example.org/p.svg#g)"/>'), false],
  'an external url(...) in fill': [wrap('<rect fill="url(https://example.org/p.svg#g)"/>'), false],
  'a quoted external url(\'...\')': [wrap('<rect fill="url(\'https://example.org/p.svg#g\')"/>'), false],
  'an @import in style': [wrap('<rect style="@import \'x.css\'"/>'), false],
  'an element from another namespace': [wrap('<x:thing xmlns:x="urn:x"/>'), false],
  'a DOCTYPE/ENTITY declaration': [`<!DOCTYPE svg [<!ENTITY x "y">]>${wrap('<text>&x;</text>')}`, false],
  'a plain DOCTYPE': [`<!DOCTYPE svg>${wrap('')}`, false],
  'a file that is not well-formed': [`<svg ${NS}>${SHELF}<g></svg>`, false],
  'a root that is not svg': [`<html ${NS}>${SHELF}</html>`, false],
  'an svg root without the SVG namespace': [`<svg>${SHELF}</svg>`, false],
  'not XML at all': ['hello', false],
  // Code review of PR 279: files a browser cannot read must be refused too,
  // and a leading byte-order mark (saved by some Windows editors) is harmless.
  'an unquoted attribute value': [wrap('<rect id=x/>'), false],
  'a bare & in text': [wrap('<text>A & B</text>'), false],
  'an attribute with no value': [wrap('<rect hidden/>'), false],
  'a leading byte-order mark': ['\uFEFF' + wrap(''), true],
  // Third code review of PR 279.
  'an xml declaration': ['<?xml version="1.0" encoding="UTF-8"?>' + wrap(''), true],
  'Inkscape guides, grid, page and 3D box': [`<svg ${NS} ${INK}>${SHELF}<sodipodi:namedview id="nv"><sodipodi:guide position="0,0" orientation="1,0"/><inkscape:grid type="xygrid"/><inkscape:page x="0" y="0"/></sodipodi:namedview><defs><inkscape:perspective id="p3d"/></defs></svg>`, true],
  // A metadata block is refused, as on the patron map: its free element names
  // could be re-read as web-page markup (fourth code review of PR 279).
  'an older Inkscape metadata block': [wrap('<metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:cc="http://creativecommons.org/ns#" xmlns:dc="http://purl.org/dc/elements/1.1/"><cc:Work rdf:about=""><dc:format>image/svg+xml</dc:format><dc:type rdf:resource="http://purl.org/dc/dcmitype/StillImage"/><dc:title/></cc:Work></rdf:RDF></metadata>'), false],
  'web content hidden in a metadata block': [wrap('<metadata><div xmlns="http://www.w3.org/1999/xhtml">x</div></metadata>'), false],
  'a backslash escape in style': [wrap('<rect style="fill:\\75 rl(https://example.org/x.svg#a)"/>'), false],
  'an image-set in style': [wrap('<rect style="mask-image:image-set(\'https://example.org/p.png\' 1x)"/>'), false],
  'a stylesheet instruction before the map': ['<?xml-stylesheet href="https://example.org/x.css"?>' + wrap(''), false],
  'a stylesheet instruction inside the map': [wrap('<?xml-stylesheet href="https://example.org/x.css"?>'), false],
  // Fourth code review of PR 279.
  'a web-page picture in the Inkscape namespace': [wrap('<img xmlns="http://www.inkscape.org/namespaces/inkscape" src="https://example.org/t.png"/>'), false],
  'a web-page frame in the Inkscape namespace': [wrap('<iframe xmlns="http://www.inkscape.org/namespaces/inkscape" srcdoc="x"/>'), false],
  'an outside src on a picture inside a description': [wrap('<desc><image src="https://example.org/t.png"/></desc>'), false],
  'an embedded src on a picture inside a description': [wrap('<desc><image src="data:image/png;base64,iVBORw0KGgo="/></desc>'), true],
  'a srcset on a picture': [wrap('<image srcset="https://example.org/t.png 1x"/>'), false],
  'a Windows export path written by Inkscape': [`<svg ${NS} ${INK} inkscape:export-filename="C:\\Users\\x\\floor.png" sodipodi:docname="floor_1.svg">${SHELF}</svg>`, true],
  // Fifth code review of PR 279.
  'a CDATA section': [wrap('<desc><text><![CDATA[><img src=x onerror=alert(1)>]]></text></desc>'), false],
  'a control character in text': [wrap('<text>a\u000Bb</text>'), false],
  'a non-character U+FFFE in text': [wrap('<text>a\uFFFEb</text>'), false],
  'Hebrew and an emoji in text': [wrap('<text>קומה 1 \u{1F4DA}</text>'), true],
  // Sixth code review of PR 279.
  'a reference to a forbidden character &#1;': [wrap('<text>&#1;</text>'), false],
  'a reference to a forbidden character &#xFFFE;': [wrap('<text>&#xFFFE;</text>'), false],
  'a reference to half a surrogate pair &#55296;': [wrap('<text>&#55296;</text>'), false],
  'a "]]>" in text': [wrap('<text>a ]]> b</text>'), false],
  'ordinary character references': [wrap('<text>&#1511;&#x5D5;&#10;&#x1F4DA;&amp;</text>'), true],
};
for (const n of [0, 1, 2]) {
  SAMPLES[`the live floor plan floor_${n}.svg`] = [
    readFileSync(new URL(`../../maps/floor_${n}.svg`, import.meta.url), 'utf8'), true,
  ];
}

describe.each(Object.entries(SAMPLES))('%s', (_name, [source, safe]) => {
  test(`server and Map Editor agree (${safe ? 'safe' : 'forbidden'})`, () => {
    const serverOk = findSvgSafetyProblems(source).length === 0;
    const cleaned = sanitizeSvgMarkup(source);
    const adminOk = cleaned !== null && cleaned.removed === 0;
    expect(serverOk).toBe(safe);
    expect(adminOk).toBe(safe);
  });
});
