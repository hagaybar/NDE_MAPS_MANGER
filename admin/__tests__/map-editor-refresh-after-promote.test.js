/** @jest-environment jsdom */
/**
 * Issue #256: after a promote, the Map Editor must wait until CloudFront serves
 * the NEW floor map before it redraws, and then redraw exactly once.
 *
 * The test loads the two Map Editor helpers under the exact addresses
 * map-editor.js uses (read from its source), so it sees the same module copies
 * the running app does: the floor loader that records which version of the map
 * is on screen, and the promote listener that waits for a newer one.
 */
import { jest } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const COMPONENTS = path.join(__dirname, '..', 'components');
const MAP_EDITOR_SRC = fs.readFileSync(path.join(COMPONENTS, 'map-editor.js'), 'utf8');

function specifierFor(moduleFile) {
  const re = new RegExp(`from\\s+['"](\\./map-editor/${moduleFile.replace('.', '\\.')}[^'"]*)['"]`);
  const m = MAP_EDITOR_SRC.match(re);
  if (!m) throw new Error(`map-editor.js does not import ${moduleFile}`);
  return '../components/' + m[1].slice(2);
}

function response(etag) {
  return {
    ok: true,
    status: 200,
    headers: { get: (h) => (h.toLowerCase() === 'etag' ? etag : null) },
    text: async () => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>',
  };
}

async function flush() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe('Map Editor refresh after a promote (#256)', () => {
  let loadFloorSvg, installPromoteRefreshListener, dispose;

  beforeEach(async () => {
    jest.resetModules();
    jest.useFakeTimers();
    ({ loadFloorSvg } = await import(specifierFor('svg-loader.js')));
    ({ installPromoteRefreshListener } = await import(specifierFor('promote-refresh.js')));
  });

  afterEach(() => {
    if (dispose) dispose();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('waits while the old map is still served, then redraws once with the new one', async () => {
    // The floor on screen was served as version "A".
    const served = ['A', 'A', 'A', 'B', 'B', 'B'];
    jest.spyOn(global, 'fetch').mockImplementation(async () => response(served.shift() ?? 'B'));
    const container = document.createElement('div');
    await loadFloorSvg(1, container);

    const reloadFloor = jest.fn();
    dispose = installPromoteRefreshListener({ getCurrentFloor: () => 1, reloadFloor });
    document.dispatchEvent(new CustomEvent('svg-promoted', {
      detail: { promotedVersions: { 'maps/floor_1.svg': 'updated' } },
    }));

    // Two checks still see the old map "A": no redraw yet.
    await jest.advanceTimersByTimeAsync(3000); await flush();
    expect(reloadFloor).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(3000); await flush();
    expect(reloadFloor).not.toHaveBeenCalled();

    // The third check sees the new map "B": redraw once.
    await jest.advanceTimersByTimeAsync(3000); await flush();
    expect(reloadFloor).toHaveBeenCalledTimes(1);
    expect(reloadFloor).toHaveBeenCalledWith(1);

    // And never again.
    await jest.advanceTimersByTimeAsync(30000); await flush();
    expect(reloadFloor).toHaveBeenCalledTimes(1);
  });

  test('redraws once when the new map is served at the first check', async () => {
    const served = ['A', 'B'];
    jest.spyOn(global, 'fetch').mockImplementation(async () => response(served.shift() ?? 'B'));
    const container = document.createElement('div');
    await loadFloorSvg(1, container);

    const reloadFloor = jest.fn();
    dispose = installPromoteRefreshListener({ getCurrentFloor: () => 1, reloadFloor });
    document.dispatchEvent(new CustomEvent('svg-promoted', {
      detail: { promotedVersions: { 'maps/floor_1.svg': 'updated' } },
    }));

    await jest.advanceTimersByTimeAsync(3000); await flush();
    expect(reloadFloor).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(30000); await flush();
    expect(reloadFloor).toHaveBeenCalledTimes(1);
  });
});
