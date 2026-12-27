/**
 * Map Editor CSV loader.
 *
 * Fetches the raw mapping.csv text from CloudFront with `cache: 'no-cache'` so a
 * reload after any CSV re-upload sees fresh data. This is the same sticky
 * stale-cache fix documented in CLAUDE.md ("Floor SVG and mapping.csv fetches
 * must use cache: 'no-cache'") — the Map Editor's own CSV fetch was missing it
 * (#91). Extracted from map-editor.js so the cache contract is unit-testable
 * without booting the whole initMapEditor pipeline.
 *
 * @param {string} cloudfrontUrl - CloudFront origin (no trailing slash)
 * @returns {Promise<string>} raw CSV text
 * @throws {Error} on a non-OK HTTP response
 */
export async function fetchMappingCsvText(cloudfrontUrl) {
  return (await fetchPublicCsv(cloudfrontUrl)).text();
}

async function fetchPublicCsv(cloudfrontUrl) {
  const response = await fetch(`${cloudfrontUrl}/data/mapping.csv`, { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  return response;
}

/**
 * The table and its version (#303). The public copy is quicker, but can stay
 * behind for some seconds after a save; `askServer` reads the stored table
 * itself. If the server can't answer, the public copy is used. An outdated copy
 * is still caught at save time, because its version goes back with the save.
 *
 * @param {{ apiEndpoint: string, cloudfrontUrl: string, headers: Object, askServer: boolean }} from
 * @returns {Promise<{ text: string, version: string|undefined }>}
 * @throws {Error} when neither copy can be read
 */
export async function fetchTable({ apiEndpoint, cloudfrontUrl, headers, askServer }) {
  if (askServer) try {
    const response = await fetch(`${apiEndpoint}/api/csv`, { cache: 'no-store', headers });
    const version = response.ok ? response.headers?.get('X-Table-Version') : null;
    if (version) return { text: await response.text(), version };
  } catch (err) {
    console.warn('[MapEditor] Server copy of the table unavailable, using the public one:', err);
  }
  const response = await fetchPublicCsv(cloudfrontUrl);
  const etag = response.headers?.get('ETag') || '';
  return { text: await response.text(), version: etag.replace(/^W\//, '').replace(/"/g, '') || undefined };
}
