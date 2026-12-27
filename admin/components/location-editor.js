// Location Editor Component - New card-based UI for location management
import i18n from '../i18n.js?v=5';
import { applyRoleBasedUI, isAdmin } from '../auth-guard.js?v=8';
import { renderLocationRow } from './location-row.js?v=5';
import { setupCollapsibleSections } from './results-container.js?v=8';
import { showEditLocationDialog, setCollections } from './edit-location-dialog.js?v=7';
import { showDeleteLocationDialog } from './delete-location-dialog.js?v=5';
import { addToTrash, getTrashCount, restoreFromTrash } from '../services/trash-service.js?v=5';
import { initTrashView } from './trash-view.js?v=6';
import { showBatchEditDialog } from './batch-edit-dialog.js?v=5';
import { showBatchActionBar, hideBatchActionBar, updateBatchCount } from './batch-action-bar.js?v=5';
import { showFullTableView } from './full-table-view.js?v=5';
import { initKeyboardShortcuts, registerDefaultShortcuts, cleanupKeyboardShortcuts } from '../services/keyboard-shortcuts.js?v=5';
import { environment } from '../environment.js?v=2';
import { getAuthHeaders, getCurrentUsername, showToast } from '../app.js?v=28';

// Module-level variables
let csvData = [];
let filteredData = [];
let selectedRows = new Set();
let lastSearch = null; // #291 review: re-shown after each save
let tableLoaded = false; // #291 review: false while the table is missing, so nothing is saved over it
let lastSavedAt = 0; // #291 review: server time of our last save (ms), see loadCSVData
// #291 review: a row's lasting identity. Positions shift when a save removes a
// row. A symbol, so it is copied with the row but never searched or saved.
const ROW_ID = Symbol('rowId');
let nextRowId = 1;
let saveQueue = Promise.resolve(); // saves and loads, one at a time (commitTable)
// Module-singleton guard for the localeChanged re-render listener (leak class
// #133): initLocationEditor runs on every Location-tab visit, so an unguarded
// anonymous listener accumulated one handler per visit.
let _localeListenerAttached = false;
const CLOUDFRONT_URL = environment.publicUrl;

// Fallback translations
const FALLBACKS = {
  'locationEditor.title': { en: 'Location Editor', he: 'עורך מיקומים' },
  'locationEditor.emptyState': { en: 'Search to find location mappings', he: 'חפש כדי למצוא מיפויי מיקומים' },
  'locationEditor.loading': { en: 'Loading...', he: 'טוען...' },
  'locationEditor.error': { en: 'Failed to load data', he: 'שגיאה בטעינת הנתונים' },
  'locationEditor.notLoaded': { en: 'The shelf table is not loaded, so nothing was saved. Reload the page and try again.', he: 'טבלת המדפים לא נטענה, ולכן דבר לא נשמר. יש לרענן את הדף ולנסות שוב.' },
  'locationEditor.alreadyInTable': { en: 'This location is already in the table', he: 'המיקום הזה כבר נמצא בטבלה' },
  'locationEditor.rowGone': { en: 'This location is no longer in the table', he: 'המיקום הזה כבר אינו בטבלה' },
  'locationEditor.badShelf': { en: 'Not saved. Location {range}: shelf "{shelf}" is not on the map of floor {floor}.', he: 'לא נשמר. מיקום {range}: המדף "{shelf}" לא נמצא במפה של קומה {floor}.' },
  'locationEditor.badFloor': { en: 'Not saved. Location {range}: the floor is missing or wrong.', he: 'לא נשמר. מיקום {range}: הקומה חסרה או שגויה.' },
  'locationEditor.moreProblems': { en: 'Locations with a problem: {count}.', he: 'מיקומים עם בעיה: {count}.' },
  'locationEditor.addLocation': { en: 'Add Location', he: 'הוסף מיקום' },
  'locationEditor.viewTrash': { en: 'Trash', he: 'סל מחזור' },
  'locationEditor.backToSearch': { en: 'Back to Search', he: 'חזרה לחיפוש' },
  'fullTable.viewButton': { en: 'View Full Table', he: 'הצג טבלה מלאה' },
  'common.error': { en: 'An error occurred', he: 'אירעה שגיאה' }
};

/**
 * Translation helper with fallbacks
 * @param {string} key - Translation key
 * @returns {string} Translated string
 */
function t(key) {
  const value = i18n.t(key);
  if (value === key && FALLBACKS[key]) {
    const locale = i18n.getLocale() || 'en';
    return FALLBACKS[key][locale] || FALLBACKS[key]['en'];
  }
  return value;
}

/**
 * Escape HTML special characters
 * @param {string} str - String to escape
 * @returns {string} Escaped string
 */
function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  const div = document.createElement('div');
  div.textContent = String(str);
  return div.innerHTML;
}

/**
 * Re-render the location editor in place on a language toggle. Named handler
 * bound exactly once (leak class #133) — reads the persistent #location-editor
 * element by id rather than closing over a per-visit `container` arg.
 */
function handleLocationEditorLocaleChanged() {
  const container = document.getElementById('location-editor');
  if (!container) return;
  container.innerHTML = renderEditor();
  setupEditorEvents();
  if (filteredData.length > 0) {
    renderResults();
  }
  applyRoleBasedUI();
}

/**
 * Initialize the Location Editor component
 */
export function initLocationEditor() {
  const container = document.getElementById('location-editor');
  if (!container) {
    console.error('Location Editor container not found');
    return;
  }

  container.innerHTML = renderEditor();
  setupEditorEvents();
  lastSearch = null; // the search box starts empty
  loadCSVData();
  setupKeyboardShortcuts();

  // Listen for locale changes to re-render. Bind exactly once (leak class #133).
  if (!_localeListenerAttached) {
    _localeListenerAttached = true;
    document.addEventListener('localeChanged', handleLocationEditorLocaleChanged);
  }
}

/**
 * Set up keyboard shortcuts for the editor
 */
function setupKeyboardShortcuts() {
  initKeyboardShortcuts();

  registerDefaultShortcuts({
    focusSearch: () => {
      const searchInput = document.getElementById('location-search-input');
      if (searchInput) {
        searchInput.focus();
        searchInput.select();
      }
    },
    selectAll: () => {
      // Only select all if we have filtered results
      if (filteredData.length > 0 && currentView === 'search') {
        handleSelectAll();
      }
    },
    escape: () => {
      // Clear selection if any
      if (selectedRows.size > 0) {
        clearSelections();
      }
    }
  });
}

// Track current view mode
let currentView = 'search'; // 'search' or 'trash'

/**
 * Render the editor container HTML
 * @returns {string} HTML string
 */
function renderEditor() {
  const trashCount = getTrashCount();
  const trashBadge = trashCount > 0 ? `<span class="trash-badge">${trashCount}</span>` : '';

  return `
    <div class="location-editor-container">
      <!-- Action Bar -->
      <div class="location-editor-actions flex items-center justify-between mb-4 pb-3 border-b border-gray-200">
        <div class="flex items-center gap-3">
          ${currentView === 'trash' ? `
            <button id="back-to-search-btn" class="flex items-center gap-2 text-gray-600 hover:text-gray-900 transition-colors">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 19l-7-7m0 0l7-7m-7 7h18"/>
              </svg>
              ${escapeHtml(t('locationEditor.backToSearch'))}
            </button>
          ` : `
            <button id="view-trash-btn" class="flex items-center gap-2 text-gray-600 hover:text-gray-900 transition-colors relative">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/>
              </svg>
              ${escapeHtml(t('locationEditor.viewTrash'))}
              ${trashBadge}
            </button>
          `}
        </div>
        <div class="flex items-center gap-3">
          <button
            id="view-full-table-btn"
            class="view-full-table-btn"
          >
            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 10h18M3 14h18m-9-4v8m-7 0h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z"/>
            </svg>
            ${escapeHtml(t('fullTable.viewButton'))}
          </button>
          <button
            id="add-location-btn"
            class="btn btn-primary flex items-center gap-2"
          >
            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"/>
            </svg>
            ${escapeHtml(t('locationEditor.addLocation'))}
          </button>
        </div>
      </div>

      ${currentView === 'trash' ? `
        <!-- Trash View Container -->
        <div id="trash-container"></div>
      ` : `
        <!-- Search Box Component Placeholder -->
        <div id="search-box-container" class="mb-6"></div>

        <!-- Results Container -->
        <div id="results-container" class="results-container">
          <div class="empty-state">
            <svg class="empty-state-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/>
            </svg>
            <p class="empty-state-text">${escapeHtml(t('locationEditor.emptyState'))}</p>
          </div>
        </div>
      `}
    </div>
  `;
}

/**
 * Load CSV data from CloudFront, after any save still on its way (#291 review).
 */
function loadCSVData() {
  const run = saveQueue.then(fetchTable);
  saveQueue = run.catch(() => {});
  return run;
}

async function fetchTable() {
  try {
    const response = await fetch(`${CLOUDFRONT_URL}/data/mapping.csv`, { cache: 'no-cache' });
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    const text = await response.text();
    // #291 review: right after a save the web copy can still be the older one.
    // Last-Modified has whole seconds, so compare on seconds.
    const servedAt = Date.parse(response.headers?.get('Last-Modified') || '');
    const olderThanOurSave = servedAt < Math.floor(lastSavedAt / 1000) * 1000;
    if (!olderThanOurSave) {
      const rows = parseCSV(text);
      if (rows.length === 0) throw new Error(t('locationEditor.error'));
      csvData = keepRowIds(rows, csvData);
      // The old results and ticks point at positions in the previous table.
      filteredData = [];
      clearSelections();
      rerunSearch(); // a search made during the load showed the previous table
    }
    tableLoaded = true;

    // Dispatch event to notify that data is loaded
    document.dispatchEvent(new CustomEvent('locationDataLoaded', {
      detail: { data: csvData, count: csvData.length }
    }));

    console.log(`[LocationEditor] Loaded ${csvData.length} location records`);
  } catch (error) {
    console.error('[LocationEditor] Failed to load CSV:', error);
    tableLoaded = false;
    const resultsContainer = document.getElementById('results-container');
    if (resultsContainer) {
      resultsContainer.innerHTML = `
        <div class="error-state">
          <svg class="error-state-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/>
          </svg>
          <p class="error-state-text">${escapeHtml(t('common.error'))}: ${escapeHtml(error.message)}</p>
        </div>
      `;
    }
  }
}

/**
 * Parse CSV text into array of objects
 * @param {string} text - CSV text content
 * @returns {Array} Parsed data array
 */
function parseCSV(text) {
  const lines = text.split(/\r?\n/).filter(line => line.trim());
  if (lines.length === 0) return [];

  const headers = parseCSVLine(lines[0]);
  const data = [];

  for (let i = 1; i < lines.length; i++) {
    const values = parseCSVLine(lines[i]);
    const row = { _index: i - 1, [ROW_ID]: nextRowId++ }; // Store original index for editing
    headers.forEach((header, index) => {
      row[header] = values[index] || '';
    });
    data.push(row);
  }

  return data;
}

/**
 * Parse a single CSV line, handling quoted fields
 * @param {string} line - CSV line
 * @returns {Array} Parsed fields
 */
function parseCSVLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    const nextChar = line[i + 1];

    if (inQuotes) {
      if (char === '"' && nextChar === '"') {
        current += '"';
        i++; // Skip next quote
      } else if (char === '"') {
        inQuotes = false;
      } else {
        current += char;
      }
    } else {
      if (char === '"') {
        inQuotes = true;
      } else if (char === ',') {
        result.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
  }
  result.push(current.trim());

  return result;
}

/**
 * Set up event listeners for the editor
 */
function setupEditorEvents() {
  // Listen for search events from search-box component
  document.addEventListener('locationSearch', handleSearch);

  // Listen for search clear events
  document.addEventListener('locationSearchClear', handleSearchClear);

  // Listen for edit events
  document.addEventListener('locationEdit', handleEditLocation);

  // Listen for delete events
  document.addEventListener('locationDelete', handleDeleteLocation);

  // Listen for trash updates
  document.addEventListener('trashUpdated', handleTrashUpdate);

  // Set up action bar buttons
  setupActionBarEvents();
}

/**
 * Set up action bar event handlers
 */
function setupActionBarEvents() {
  // Add Location button
  const addBtn = document.getElementById('add-location-btn');
  if (addBtn) {
    addBtn.addEventListener('click', handleAddLocation);
  }

  // View Full Table button
  const fullTableBtn = document.getElementById('view-full-table-btn');
  if (fullTableBtn) {
    fullTableBtn.addEventListener('click', handleViewFullTable);
  }

  // View Trash button
  const trashBtn = document.getElementById('view-trash-btn');
  if (trashBtn) {
    trashBtn.addEventListener('click', () => {
      switchView('trash');
    });
  }

  // Back to Search button
  const backBtn = document.getElementById('back-to-search-btn');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      switchView('search');
    });
  }
}

/**
 * Handle view full table button click
 */
function handleViewFullTable() {
  if (csvData.length === 0) {
    console.warn('[LocationEditor] No data to display in full table');
    return;
  }
  showFullTableView(csvData);
}

/**
 * Switch between search and trash views
 * @param {string} view - 'search' or 'trash'
 */
function switchView(view) {
  currentView = view;
  const container = document.getElementById('location-editor');
  if (!container) return;

  container.innerHTML = renderEditor();
  setupActionBarEvents();

  if (view === 'trash') {
    const trashContainer = document.getElementById('trash-container');
    if (trashContainer) {
      initTrashView(trashContainer, {
        onRestore: handleRestoredItem
      });
    }
  } else {
    // Re-render search results if we had any
    if (filteredData.length > 0) {
      renderResults();
    }
  }

  applyRoleBasedUI();
}

/**
 * Put a row from the trash back in the table
 * @param {Object} row - Row data from the trash
 * @param {string} trashId - Its place in the trash
 */
async function handleRestoredItem(row, trashId) {
  // #291 review: restores run one at a time (Restore All starts several), each
  // adding to the table as last saved. The row leaves the trash only once it is
  // in the saved table, so closing the page in between loses nothing.
  const { _index, ...clean } = row;
  try {
    // Before the save worked, deleted rows went to the trash but stayed in the
    // table. Restoring one of those must not add it again.
    let added = false;
    await commitTable(rows => {
      if (rows.some(r => contentKey(r) === contentKey(clean))) return null;
      added = true;
      return [...rows, clean];
    });
    restoreFromTrash(trashId);
    if (!added) {
      showToast(t('locationEditor.alreadyInTable'), 'info');
      return;
    }
    rerunSearch();
    document.dispatchEvent(new CustomEvent('locationRestored', {
      detail: { row }
    }));
  } catch (error) {
    console.error('[LocationEditor] Failed to restore item:', error);
    reportError(error);
  }
}

/**
 * Handle trash update event
 */
function handleTrashUpdate() {
  // Update trash badge if in search view
  if (currentView === 'search') {
    const trashBtn = document.getElementById('view-trash-btn');
    if (trashBtn) {
      const count = getTrashCount();
      const badge = trashBtn.querySelector('.trash-badge');
      if (count > 0) {
        if (badge) {
          badge.textContent = count;
        } else {
          trashBtn.insertAdjacentHTML('beforeend', `<span class="trash-badge">${count}</span>`);
        }
      } else if (badge) {
        badge.remove();
      }
    }
  }
}

/**
 * Handle add location button click
 */
async function handleAddLocation() {
  if (!tableLoaded) {
    reportError(new Error(t('locationEditor.notLoaded')));
    return;
  }

  // Extract unique collections for the dropdown
  const uniqueCollections = extractUniqueCollections();
  setCollections(uniqueCollections);

  try {
    const result = await showEditLocationDialog({
      row: null, // null indicates new row
      allRows: csvData,
      onSave: async (newRow) => {
        await commitTable(rows => [...rows, { ...newRow }]);
      }
    });

    if (result && result.success) {
      rerunSearch();
      document.dispatchEvent(new CustomEvent('locationAdded', {
        detail: { row: result.row, index: csvData.length - 1 }
      }));
    }
  } catch (error) {
    console.error('[LocationEditor] Add failed:', error);
    reportError(error);
  }
}

/**
 * Handle search event from search box
 * @param {CustomEvent} event - Search event with query and criteria
 */
function handleSearch(event) {
  const { query, criteria } = event.detail;
  lastSearch = { query, criteria };

  if (!query || query.trim() === '') {
    handleSearchClear();
    return;
  }

  const lowerQuery = query.toLowerCase().trim();

  // Filter data based on criteria
  filteredData = csvData.filter(row => {
    switch (criteria) {
      case 'callNumber':
        // Search in rangeStart and rangeEnd
        return (row.rangeStart || '').toLowerCase().includes(lowerQuery) ||
               (row.rangeEnd || '').toLowerCase().includes(lowerQuery);
      case 'collection':
        // Search in collectionName and collectionNameHe
        return (row.collectionName || '').toLowerCase().includes(lowerQuery) ||
               (row.collectionNameHe || '').toLowerCase().includes(lowerQuery);
      case 'shelfNumber':
        // Search in shelfLabel and shelfLabelHe
        return (row.shelfLabel || '').toLowerCase().includes(lowerQuery) ||
               (row.shelfLabelHe || '').toLowerCase().includes(lowerQuery);
      default:
        // Search all fields
        return Object.values(row).some(val =>
          String(val).toLowerCase().includes(lowerQuery)
        );
    }
  });

  renderResults();

  // Dispatch search results event
  document.dispatchEvent(new CustomEvent('locationSearchResults', {
    detail: { count: filteredData.length, query, criteria }
  }));
}

/**
 * Handle search clear event
 */
function handleSearchClear() {
  lastSearch = null;
  filteredData = [];
  selectedRows.clear();

  const resultsContainer = document.getElementById('results-container');
  if (resultsContainer) {
    resultsContainer.innerHTML = `
      <div class="empty-state">
        <svg class="empty-state-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/>
        </svg>
        <p class="empty-state-text">${escapeHtml(t('locationEditor.emptyState'))}</p>
      </div>
    `;
  }
}

/**
 * Handle edit location event
 * @param {CustomEvent} event - Edit event with row data
 */
async function handleEditLocation(event) {
  const { index, row } = event.detail;
  const id = csvData[index]?.[ROW_ID];

  // Extract unique collections for the dropdown
  const uniqueCollections = extractUniqueCollections();
  setCollections(uniqueCollections);

  try {
    const result = await showEditLocationDialog({
      row,
      allRows: csvData,
      onSave: async (updatedRow) => {
        await commitTable(rows => {
          // Only what the user changed: an earlier save may have changed the
          // rest of this row since the dialog opened.
          const target = rows[positionOf(rows, id)];
          Object.keys(updatedRow).forEach(key => {
            if (key !== '_index' && (updatedRow[key] ?? '') !== (row?.[key] ?? '')) target[key] = updatedRow[key];
          });
          return rows;
        });
      }
    });

    if (result && result.success) {
      rerunSearch();
      document.dispatchEvent(new CustomEvent('locationSaved', {
        detail: { index, row: result.row }
      }));
    }
  } catch (error) {
    console.error('[LocationEditor] Edit failed:', error);
    reportError(error);
  }
}

/**
 * Handle delete location event
 * @param {CustomEvent} event - Delete event with row data
 */
async function handleDeleteLocation(event) {
  const { index, row } = event.detail;
  const id = csvData[index]?.[ROW_ID];

  try {
    const result = await showDeleteLocationDialog({ row, index });

    if (result && result.confirmed) {
      // #291 review: the row leaves the table and goes to the trash only
      // after the server accepts the save.
      let removed;
      await commitTable(rows => {
        [removed] = rows.splice(positionOf(rows, id), 1);
        return rows;
      });
      addToTrash(removed, index, getCurrentUsername());
      rerunSearch();

      document.dispatchEvent(new CustomEvent('locationDeleted', {
        detail: { index, row }
      }));
    }
  } catch (error) {
    console.error('[LocationEditor] Delete failed:', error);
    reportError(error);
  }
}

/**
 * Extract unique collections from CSV data
 * @returns {Array<{name: string, nameHe: string}>} Unique collections
 */
function extractUniqueCollections() {
  const collectionsMap = new Map();

  csvData.forEach(row => {
    const name = row.collectionName || '';
    const nameHe = row.collectionNameHe || '';

    if (name && !collectionsMap.has(name)) {
      collectionsMap.set(name, { name, nameHe });
    }
  });

  return Array.from(collectionsMap.values()).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
}

/**
 * #291 review: every save from the Location Editor goes through here, one at
 * a time. The change is built on a copy of the table as last saved, sent, and
 * adopted only when the server accepts it, so a refused save changes nothing
 * and is never sent again by a later save.
 * @param {Function} buildRows - gets a copy of the rows, returns the new rows,
 *   or null when there is nothing to save
 */
function commitTable(buildRows) {
  const run = saveQueue.then(async () => {
    // A save rewrites the whole table: never build one on a missing table.
    if (!tableLoaded) throw new Error(t('locationEditor.notLoaded'));
    const next = buildRows(csvData.map(r => ({ ...r })));
    if (!next) return;
    await putCsv(next);
    const tickedIds = new Set([...selectedRows].map(i => csvData[i]?.[ROW_ID]));
    next.forEach((r, i) => {
      r._index = i;
      r[ROW_ID] ??= nextRowId++;
    });
    csvData = next;
    // Keep the ticks on the same locations, wherever they now stand.
    if (tickedIds.size > 0) {
      selectedRows.clear();
      next.forEach(r => { if (tickedIds.has(r[ROW_ID])) selectedRows.add(r._index); });
      handleSelectionChange();
    }
  });
  saveQueue = run.catch(() => {});
  return run;
}

/** Where a row stands now; refuses when an earlier save removed it. */
function positionOf(rows, id) {
  const at = id === undefined ? -1 : rows.findIndex(r => r[ROW_ID] === id);
  if (at === -1) throw new Error(t('locationEditor.rowGone'));
  return at;
}

/** A row's content as text, to tell whether two rows hold the same location. */
function contentKey(row) {
  return JSON.stringify(Object.keys(row).filter(k => k !== '_index' && row[k]).sort().map(k => [k, row[k]]));
}

/**
 * #291 review: after a reload, rows that did not change keep their identity,
 * so a dialog opened before the reload can still save.
 */
function keepRowIds(rows, previous) {
  const ids = new Map();
  previous.forEach(r => {
    const key = contentKey(r);
    ids.set(key, [...(ids.get(key) || []), r[ROW_ID]]);
  });
  rows.forEach(r => { r[ROW_ID] = ids.get(contentKey(r))?.shift() ?? r[ROW_ID]; });
  return rows;
}

/** Show the current search again on the table as last saved. */
function rerunSearch() {
  if (lastSearch && lastSearch.query) {
    handleSearch(new CustomEvent('locationSearch', { detail: lastSearch }));
  }
}

/** Show a failed save to staff (the reason the server gave) and announce it. */
function reportError(error) {
  showToast(error.message, 'error');
  document.dispatchEvent(new CustomEvent('locationError', {
    detail: { message: error.message }
  }));
}

/** What a refusal for a bad shelf or floor means, in words, or '' for others. */
function shelfProblem(errors, rows) {
  const first = Array.isArray(errors) ? errors[0] : null;
  if (!first?.type) return '';
  const row = rows[first.rowIndex] || {};
  const message = t(first.type === 'invalid-floor' ? 'locationEditor.badFloor' : 'locationEditor.badShelf')
    .replace('{range}', () => `${row.rangeStart || ''} - ${row.rangeEnd || ''}`)
    .replace('{shelf}', () => first.svgCode ?? '')
    .replace('{floor}', () => first.floor ?? '');
  return errors.length > 1
    ? `${message} ${t('locationEditor.moreProblems').replace('{count}', errors.length)}`
    : message;
}

/**
 * #291: save where the rest of the app saves (PUT <api>/api/csv, JSON
 * { csvContent, username }, the app's sign-in header) and show the server's
 * reason when it refuses.
 */
async function putCsv(rows) {
  const response = await fetch(`${environment.apiEndpoint}/api/csv`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders()
    },
    body: JSON.stringify({
      csvContent: convertToCSV(rows),
      username: getCurrentUsername()
    })
  });

  if (!response.ok) {
    let serverMsg = '';
    try {
      const body = await response.json();
      serverMsg = shelfProblem(body?.errors, rows) || body?.error || body?.message || '';
    } catch (_) { /* non-JSON body */ }
    throw new Error(serverMsg || `HTTP error! status: ${response.status}`);
  }

  document.dispatchEvent(new CustomEvent('mapping-saved')); // #303: the Map Editor reloads

  // The version file's name carries the server's time of this save:
  // mapping_2026-12-23T10-00-05-500Z_<who>.csv
  const saved = await response.json().catch(() => null);
  const m = /mapping_(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z/.exec(saved?.versionSaved || '');
  if (m) lastSavedAt = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`);
}

/**
 * Convert data array to CSV string
 * @param {Array} data - Array of row objects
 * @returns {string} CSV string
 */
function convertToCSV(data) {
  if (data.length === 0) return '';

  // Get headers from first row (excluding _index)
  const headers = Object.keys(data[0]).filter(h => h !== '_index');

  // Create CSV lines
  const lines = [headers.join(',')];

  data.forEach(row => {
    const values = headers.map(header => {
      // One line per location: the server reads every line break as a new row.
      const value = String(row[header] ?? '').replace(/\s*[\r\n]+\s*/g, ' ');
      // Escape quotes and wrap in quotes if contains comma or quote
      if (value.includes(',') || value.includes('"')) {
        return `"${value.replace(/"/g, '""')}"`;
      }
      return value;
    });
    lines.push(values.join(','));
  });

  return lines.join('\n');
}

/**
 * Render search results grouped by Floor > Collection
 */
function renderResults() {
  const resultsContainer = document.getElementById('results-container');
  if (!resultsContainer) return;

  if (filteredData.length === 0) {
    resultsContainer.innerHTML = `
      <div class="empty-state">
        <svg class="empty-state-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
        </svg>
        <p class="empty-state-text">${escapeHtml(t('search.noResults'))}</p>
        <p class="empty-state-hint">${escapeHtml(t('emptyState.tryDifferent'))}</p>
      </div>
    `;
    return;
  }

  // Group by floor, then by collection
  const grouped = groupByFloorAndCollection(filteredData);

  // Render grouped results
  resultsContainer.innerHTML = renderGroupedResults(grouped);

  // Set up event listeners for collapsible sections
  setupCollapsibleSections(resultsContainer);

  // Set up row events (checkboxes, edit, delete buttons)
  setupRowEvents();

  // Apply role-based UI for delete buttons
  applyRoleBasedUI();
}

/**
 * Group data by floor and then by collection
 * @param {Array} data - Filtered data
 * @returns {Map} Grouped data structure
 */
function groupByFloorAndCollection(data) {
  const floorGroups = new Map();

  data.forEach(row => {
    const floor = row.floor || '0';
    const collection = i18n.getLocale() === 'he'
      ? (row.collectionNameHe || row.collectionName || 'Unknown')
      : (row.collectionName || row.collectionNameHe || 'Unknown');

    if (!floorGroups.has(floor)) {
      floorGroups.set(floor, new Map());
    }

    const collections = floorGroups.get(floor);
    if (!collections.has(collection)) {
      collections.set(collection, []);
    }

    collections.get(collection).push(row);
  });

  return floorGroups;
}

/**
 * Render grouped results HTML
 * @param {Map} grouped - Grouped data
 * @returns {string} HTML string
 */
function renderGroupedResults(grouped) {
  const floorLabels = {
    '0': { en: 'Entrance Floor', he: 'קומת כניסה' },
    '1': { en: 'First Floor', he: 'קומה ראשונה' },
    '2': { en: 'Second Floor', he: 'קומה שנייה' }
  };

  const locale = i18n.getLocale() || 'en';
  let html = '';

  // Sort floors
  const sortedFloors = [...grouped.keys()].sort((a, b) => Number(a) - Number(b));

  sortedFloors.forEach(floor => {
    const collections = grouped.get(floor);
    const floorLabel = floorLabels[floor]
      ? floorLabels[floor][locale]
      : `${t('floors.title')} ${floor}`;

    // Count total locations in this floor
    let floorCount = 0;
    collections.forEach(rows => {
      floorCount += rows.length;
    });

    html += `
      <div class="floor-group" data-floor="${floor}">
        <button class="floor-header collapsible-header" aria-expanded="true">
          <span class="floor-header-content">
            <svg class="collapse-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"/>
            </svg>
            <span class="floor-title">${escapeHtml(floorLabel)}</span>
            <span class="floor-count">(${floorCount} ${locale === 'he' ? 'מיקומים' : 'locations'})</span>
          </span>
        </button>
        <div class="floor-content collapsible-content">
          ${renderCollectionGroups(collections, floor)}
        </div>
      </div>
    `;
  });

  return html;
}

/**
 * Render collection groups within a floor
 * @param {Map} collections - Collection groups
 * @param {string} floor - Floor number
 * @returns {string} HTML string
 */
function renderCollectionGroups(collections, floor) {
  const locale = i18n.getLocale() || 'en';
  let html = '';

  // Sort collections alphabetically
  const sortedCollections = [...collections.keys()].sort((a, b) => a.localeCompare(b));

  sortedCollections.forEach(collection => {
    const rows = collections.get(collection);

    html += `
      <div class="collection-group" data-collection="${escapeHtml(collection)}">
        <button class="collection-header collapsible-header" aria-expanded="true">
          <span class="collection-header-content">
            <svg class="collapse-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"/>
            </svg>
            <span class="collection-title">${escapeHtml(collection)}</span>
            <span class="collection-count">(${rows.length})</span>
          </span>
        </button>
        <div class="collection-content collapsible-content">
          ${rows.map(row => renderLocationRow(row, floor, selectedRows.has(row._index))).join('')}
        </div>
      </div>
    `;
  });

  return html;
}

// renderLocationRow and setupCollapsibleSections are imported from their respective modules

/**
 * Set up row event handlers (checkbox, edit, delete)
 */
function setupRowEvents() {
  const resultsContainer = document.getElementById('results-container');
  if (!resultsContainer) return;

  // Checkbox events
  resultsContainer.addEventListener('change', (e) => {
    if (e.target.classList.contains('row-checkbox')) {
      const index = parseInt(e.target.dataset.index, 10);
      if (e.target.checked) {
        selectedRows.add(index);
      } else {
        selectedRows.delete(index);
      }

      // Update batch action bar
      handleSelectionChange();

      // Dispatch selection change event
      document.dispatchEvent(new CustomEvent('locationSelectionChanged', {
        detail: { selectedCount: selectedRows.size, selectedIndices: [...selectedRows] }
      }));
    }
  });

  // Edit button events
  resultsContainer.addEventListener('click', (e) => {
    const editBtn = e.target.closest('.btn-edit');
    if (editBtn) {
      const index = parseInt(editBtn.dataset.index, 10);
      const row = csvData[index];

      // Dispatch edit event
      document.dispatchEvent(new CustomEvent('locationEdit', {
        detail: { index, row }
      }));
    }

    const deleteBtn = e.target.closest('.btn-delete');
    if (deleteBtn) {
      const index = parseInt(deleteBtn.dataset.index, 10);
      const row = csvData[index];

      // Dispatch delete event
      document.dispatchEvent(new CustomEvent('locationDelete', {
        detail: { index, row }
      }));
    }
  });
}

/**
 * Get the current CSV data
 * @returns {Array} CSV data array
 */
export function getCSVData() {
  return csvData;
}

/**
 * Get filtered data
 * @returns {Array} Filtered data array
 */
export function getFilteredData() {
  return filteredData;
}

/**
 * Get selected row indices
 * @returns {Set} Set of selected indices
 */
export function getSelectedRows() {
  return selectedRows;
}

/**
 * Clear all selections
 */
export function clearSelections() {
  selectedRows.clear();
  const checkboxes = document.querySelectorAll('.row-checkbox');
  checkboxes.forEach(cb => {
    cb.checked = false;
  });
  hideBatchActionBar();
}

/**
 * Handle selection change - show/hide batch action bar
 */
function handleSelectionChange() {
  const count = selectedRows.size;

  if (count > 0) {
    showBatchActionBar({
      count,
      onEdit: handleBatchEdit,
      onDelete: handleBatchDelete,
      onClear: handleClearSelection,
      onSelectAll: handleSelectAll
    });
    applyRoleBasedUI(); // batch delete is for administrators
  } else {
    hideBatchActionBar();
  }
}

/**
 * Handle clear selection from batch action bar
 */
function handleClearSelection() {
  clearSelections();
  document.dispatchEvent(new CustomEvent('locationSelectionChanged', {
    detail: { selectedCount: 0, selectedIndices: [] }
  }));
}

/**
 * Handle select all from batch action bar
 */
function handleSelectAll() {
  // Select all visible (filtered) items
  filteredData.forEach(row => {
    selectedRows.add(row._index);
  });

  // Update checkboxes
  const checkboxes = document.querySelectorAll('.row-checkbox');
  checkboxes.forEach(cb => {
    cb.checked = true;
  });

  // Update batch action bar
  updateBatchCount(selectedRows.size);

  // Dispatch selection change event
  document.dispatchEvent(new CustomEvent('locationSelectionChanged', {
    detail: { selectedCount: selectedRows.size, selectedIndices: [...selectedRows] }
  }));
}

/**
 * Handle batch edit from batch action bar
 */
async function handleBatchEdit() {
  if (selectedRows.size === 0) return;

  // Get selected row data
  const selectedData = [...selectedRows].map(index => csvData[index]).filter(Boolean);
  const ids = new Set(selectedData.map(r => r[ROW_ID]));

  // Extract unique collections for the dropdown
  const uniqueCollections = extractUniqueCollections();

  try {
    const result = await showBatchEditDialog({
      rows: selectedData,
      collections: uniqueCollections
    });

    if (result && result.applied && result.changes) {
      // Apply changes to selected rows
      const changes = result.changes;

      // #291 review: changes are kept only after the server accepts them.
      await commitTable(rows => {
        const targets = rows.filter(r => ids.has(r[ROW_ID]));
        if (targets.length === 0) throw new Error(t('locationEditor.rowGone'));
        targets.forEach(r => Object.assign(r, changes));
        return rows;
      });
      rerunSearch();

      // Clear selection
      clearSelections();

      // Dispatch success event
      document.dispatchEvent(new CustomEvent('batchEditComplete', {
        detail: { count: ids.size, changes }
      }));
    }
  } catch (error) {
    console.error('[LocationEditor] Batch edit failed:', error);
    reportError(error);
  }
}

/**
 * Handle batch delete from batch action bar
 */
async function handleBatchDelete() {
  if (selectedRows.size === 0 || !isAdmin()) return;

  const count = selectedRows.size;
  const locale = i18n.getLocale() || 'en';

  // Confirm batch delete
  const confirmMsg = locale === 'he'
    ? `האם אתה בטוח שברצונך להעביר ${count} פריטים לסל המחזור?`
    : `Are you sure you want to move ${count} items to trash?`;

  if (!confirm(confirmMsg)) {
    return;
  }

  try {
    // #291 review: rows leave the table and go to the trash only after the
    // server accepts the save.
    const ids = new Set([...selectedRows].map(index => csvData[index]?.[ROW_ID]));
    let removed = [];
    await commitTable(rows => {
      removed = rows.map((r, i) => [i, r]).filter(([, r]) => ids.has(r[ROW_ID]));
      if (removed.length === 0) throw new Error(t('locationEditor.rowGone'));
      return rows.filter(r => !ids.has(r[ROW_ID]));
    });
    const username = getCurrentUsername();
    removed.forEach(([index, row]) => addToTrash(row, index, username));

    // Clear selection
    clearSelections();

    rerunSearch();

    // Dispatch delete event
    document.dispatchEvent(new CustomEvent('batchDeleteComplete', {
      detail: { count }
    }));

  } catch (error) {
    console.error('[LocationEditor] Batch delete failed:', error);
    reportError(error);
  }
}

/**
 * Refresh the data from server
 */
export async function refreshData() {
  await loadCSVData(); // re-runs the current search itself
}
