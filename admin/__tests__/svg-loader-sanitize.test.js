/**
 * @jest-environment jsdom
 *
 * #205: the Map Editor draws only cleaned maps, the same way the patron map
 * (Primo add-on) cleans them. Shelves stay selectable.
 */
import { jest } from '@jest/globals';

let loadFloorSvg, indexShelvesById;
// jsdom has no CSS.escape; the shelf ids here need no escaping.
if (!global.CSS) global.CSS = { escape: (s) => s };
beforeEach(async () => {
  jest.resetModules();
  document.body.innerHTML = '<div id="map-canvas"></div>';
  ({ loadFloorSvg, indexShelvesById } = await import('../components/map-editor/svg-loader.js'));
});
afterEach(() => { delete global.fetch; });

function serve(text) {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, headers: { get: () => null }, text: () => Promise.resolve(text) });
}

test('a map with an onload attribute and a script is drawn without them; shelves still indexed', async () => {
  serve('<svg xmlns="http://www.w3.org/2000/svg" onload="x()" width="10" height="10">'
    + '<script>1</script>'
    + '<rect id="CB_0" data-map-object="shelf" data-shelf-uid="u1" onclick="y()"/></svg>');
  const canvas = document.getElementById('map-canvas');
  const svg = await loadFloorSvg(0, canvas);
  expect(svg).not.toBeNull();
  expect(canvas.querySelector('[onload]')).toBeNull();
  expect(canvas.querySelector('[onclick]')).toBeNull();
  expect(canvas.querySelector('script')).toBeNull();
  const shelves = indexShelvesById(svg, new Set(['CB_0']));
  const shelf = shelves.get('CB_0');
  expect(shelf).toBeDefined();
  expect(shelf.getAttribute('data-map-object')).toBe('shelf');
  expect(shelf.getAttribute('data-shelf-uid')).toBe('u1');
});

test('a file that is not a well-formed SVG shows the "Could not load floor map" error', async () => {
  serve('<svg xmlns="http://www.w3.org/2000/svg"><g></svg>');
  const canvas = document.getElementById('map-canvas');
  await expect(loadFloorSvg(0, canvas)).rejects.toThrow();
  expect(canvas.textContent).toContain('Could not load floor map');
  expect(canvas.querySelector('svg')).toBeNull();
});
