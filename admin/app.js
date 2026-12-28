/**
 * Primo Maps Admin - Main Application Module
 * Handles bilingual support (Hebrew RTL / English LTR) and view management
 */

import i18n from './i18n.js?v=5';
import { initCSVEditor } from './components/csv-editor.js?v=24';
import { initSVGManager } from './components/svg-manager.js?v=22';
import { initVersionHistory } from './components/version-history.js?v=20';
import { showRestoreDialog, updateRestoreDialog, hideRestoreDialog } from './components/restore-confirm-dialog.js?v=6';
import { showVersionPreview, hideVersionPreview } from './components/version-preview.js?v=20';
import authService from './auth-service.js?v=7';
import authGuard, { isAdmin } from './auth-guard.js?v=8';
import { initUserMenu } from './components/user-menu.js?v=8';
import { initUserManagement } from './components/user-management.js?v=20';
import { initLocationEditor } from './components/location-editor.js?v=10';
import { initMapEditor } from './components/map-editor.js?v=21';
import { initSearchBox } from './components/search-box.js?v=5';
import { initErrorsDashboard } from './components/errors-dashboard.js?v=25';
import logger from './services/logger.js?v=1';
import { preloadAllFloors } from './services/svg-parser.js';
import { initDebugConsole } from './components/debug-console.js?v=1';
import { environment, applyEnvironment } from './environment.js?v=2';

/**
 * Get authorization headers for API calls
 * Uses ID token instead of access token because ID token contains custom attributes (like role)
 * @returns {object} Headers object with Authorization bearer token
 */
export function getAuthHeaders() {
    // Use ID token because it contains custom:role attribute
    // Access token doesn't include custom attributes in Cognito
    const token = authService.getIdToken();
    if (token) {
        return { 'Authorization': `Bearer ${token}` };
    }
    return {};
}

/**
 * Get the current username from auth token
 * @returns {string} Username or 'unknown'
 */
export function getCurrentUsername() {
    const user = authService.getUser();
    return user?.username || 'unknown';
}

/**
 * Initialize the application
 */
async function init() {
    // #284: an address this copy does not know shows a plain notice and the
    // app does not start; the practice copy shows its SANDBOX banner.
    if (!applyEnvironment(document, environment.name ? environment : null)) return;
    try {
        // Initialize debug console for logging
        initDebugConsole();

        // Initialize auth service first
        await authService.init();

        // Initialize i18n module
        await i18n.init();

        // Warm the SVG-id cache used by data-model.validateRow's E006 rule.
        // Fire-and-forget — the parser is lenient until cache lands, and the
        // dashboard / save path will see accurate findings once it does.
        preloadAllFloors().catch(err => {
            logger.warn('system', 'preloadAllFloors failed (E006 detection will be lenient)', {
                error: err.message
            });
        });

        // Initialize auth guard (will show login overlay if not authenticated)
        await authGuard.init();

        // Initialize user menu in header
        initUserMenu('user-menu-container');

        // Update UI with current locale
        updateUI();

        // Set up event listeners
        setupEventListeners();

        // Apply role-based UI visibility
        authGuard.applyRoleBasedUI();

        // Show default view based on role
        // Admins see CSV editor, editors see SVG manager (view-only)
        const defaultView = isAdmin() ? 'csv' : 'svg';
        showView(defaultView);

        // Set up global error handlers
        logger.initErrorBoundary();

        // Make logger available globally for debugging
        window.__logger = logger;

        logger.info('system', 'Primo Maps Admin initialized');
        console.log('Primo Maps Admin initialized successfully');
    } catch (error) {
        console.error('Failed to initialize application:', error);
    }
}

/**
 * Update all translatable UI elements
 */
function updateUI() {
    // Update app title
    const appTitle = document.getElementById('app-title');
    if (appTitle) {
        appTitle.textContent = i18n.t('app.title');
    }

    // Update navigation tabs
    const navCsv = document.getElementById('nav-csv');
    if (navCsv) {
        navCsv.textContent = i18n.t('nav.csvEditor');
    }

    const navSvg = document.getElementById('nav-svg');
    if (navSvg) {
        navSvg.textContent = i18n.t('nav.svgManager');
    }

    const navVersions = document.getElementById('nav-versions');
    if (navVersions) {
        navVersions.textContent = i18n.t('nav.versionHistory');
    }

    const navUsers = document.getElementById('nav-users');
    if (navUsers) {
        navUsers.textContent = i18n.t('nav.users');
    }

    const navLocationEditor = document.getElementById('nav-location-editor');
    if (navLocationEditor) {
        navLocationEditor.textContent = i18n.t('nav.locationEditor');
    }

    const navMapEditor = document.getElementById('nav-map-editor');
    if (navMapEditor) {
        navMapEditor.textContent = i18n.t('nav.mapEditor');
    }

    const navErrors = document.getElementById('nav-errors');
    if (navErrors) {
        navErrors.textContent = i18n.t('nav.errors');
    }

    // Update all elements with data-i18n attribute
    document.querySelectorAll('[data-i18n]').forEach(element => {
        const key = element.getAttribute('data-i18n');
        element.textContent = i18n.t(key);
    });

    // Update language button active states
    const langEn = document.getElementById('lang-en');
    const langHe = document.getElementById('lang-he');
    const currentLocale = i18n.getLocale();

    if (langEn && langHe) {
        langEn.classList.toggle('active', currentLocale === 'en');
        langHe.classList.toggle('active', currentLocale === 'he');
    }

    // Update document direction and language
    const htmlElement = document.documentElement;
    htmlElement.lang = currentLocale;
    htmlElement.dir = currentLocale === 'he' ? 'rtl' : 'ltr';
}

/**
 * Set up event listeners for user interactions
 */
function setupEventListeners() {
    // Language toggle - English
    const langEn = document.getElementById('lang-en');
    if (langEn) {
        langEn.addEventListener('click', () => {
            i18n.setLocale('en');
            logger.info('user', 'Language changed', { locale: 'en' });
        });
    }

    // Language toggle - Hebrew
    const langHe = document.getElementById('lang-he');
    if (langHe) {
        langHe.addEventListener('click', () => {
            i18n.setLocale('he');
            logger.info('user', 'Language changed', { locale: 'he' });
        });
    }

    // Navigation - CSV Editor
    const navCsv = document.getElementById('nav-csv');
    if (navCsv) {
        navCsv.addEventListener('click', () => {
            showView('csv');
        });
    }

    // Navigation - SVG Manager
    const navSvg = document.getElementById('nav-svg');
    if (navSvg) {
        navSvg.addEventListener('click', () => {
            showView('svg');
        });
    }

    // Navigation - Version History
    const navVersions = document.getElementById('nav-versions');
    if (navVersions) {
        navVersions.addEventListener('click', () => {
            showView('versions');
        });
    }

    // Navigation - User Management (Admin Only)
    const navUsers = document.getElementById('nav-users');
    if (navUsers) {
        navUsers.addEventListener('click', () => {
            showView('users');
        });
    }

    // Navigation - Location Editor
    const navLocationEditor = document.getElementById('nav-location-editor');
    if (navLocationEditor) {
        navLocationEditor.addEventListener('click', () => {
            showView('location-editor');
        });
    }

    // Navigation - Map Editor
    const navMapEditor = document.getElementById('nav-map-editor');
    if (navMapEditor) {
        navMapEditor.addEventListener('click', () => {
            showView('map-editor');
        });
    }

    // Navigation - Errors Dashboard
    const navErrors = document.getElementById('nav-errors');
    if (navErrors) {
        navErrors.addEventListener('click', () => {
            showView('errors');
        });
    }

    // Listen for navigation from errors dashboard to location editor
    document.addEventListener('errorsDashboardNavigate', (event) => {
        if (event.detail?.view === 'location-editor') {
            showView('location-editor');
        }
    });

    // Listen for locale changes
    document.addEventListener('localeChanged', () => {
        updateUI();
    });
}

/**
 * Handle version preview - called when user clicks a version row
 * @param {string} versionId - The version ID to preview
 */
function handleVersionPreview(versionId) {
    showVersionPreview({
        versionId,
        onClose: () => {
            // Optional: Handle close action
        },
        onRestore: (versionId) => {
            hideVersionPreview();
            handleVersionRestore(versionId);
        }
    });
}

/**
 * Handle version restore - called when user clicks restore button
 * @param {string|Object} versionOrId - Either the version ID (legacy callers)
 *   or a full version object `{ versionId, timestamp, username }` (preferred —
 *   lets the confirm dialog display the version's date and user).
 */
async function handleVersionRestore(versionOrId) {
    const API_ENDPOINT = environment.apiEndpoint;

    const version = typeof versionOrId === 'string'
        ? { versionId: versionOrId }
        : versionOrId;
    const versionId = version.versionId;

    // Show confirmation dialog
    const result = await showRestoreDialog({
        version,
        closeOnOverlayClick: true
    });

    if (!result.confirmed) {
        return;
    }

    // POST the restore. First attempt sends no override; the "Restore anyway"
    // retry sends { override: true }. The server is the gate (#55): a broken
    // bundle is refused with 409 + requiresOverride unless override is set.
    const doRestore = (override) => fetch(
        `${API_ENDPOINT}/api/versions/csv/${versionId}/restore`,
        {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...getAuthHeaders()
            },
            body: JSON.stringify(override ? { override: true } : {})
        }
    );

    const onRestoreSuccess = () => {
        document.dispatchEvent(new CustomEvent('mapping-saved')); // #303: the Map Editor reloads
        updateRestoreDialog({
            version: { versionId },
            showSuccess: true
        });

        // Close dialog after a short delay and refresh the version list
        setTimeout(() => {
            hideRestoreDialog();
            // Refresh the version history view
            initVersionHistory({
                fileType: 'csv',
                onPreview: handleVersionPreview,
                onRestore: handleVersionRestore
            });
            showToast(i18n.t('dialog.restoreSuccess'), 'success');
        }, 1500);
    };

    try {
        // Show loading state
        showRestoreDialog({
            version,
            showLoading: true
        });

        // First attempt (no override)
        const response = await doRestore(false);

        if (response.ok) {
            onRestoreSuccess();
            return;
        }

        // #55: server warns that the version references shelves no longer on the
        // current floor maps. Re-render the dialog in warning state and await the
        // editor's explicit "Restore anyway" decision.
        if (response.status === 409) {
            const data = await response.json();
            if (data.requiresOverride) {
                const warnResult = await showRestoreDialog({
                    version,
                    showWarning: true,
                    affectedEntryCount: data.affectedEntryCount,
                    orphans: data.orphans,
                    closeOnOverlayClick: true
                });

                // Cancel: write nothing, leave the live file untouched (AC4).
                if (!warnResult.confirmed) {
                    return;
                }

                // Restore anyway: re-POST through the SAME server gate with override.
                showRestoreDialog({
                    version,
                    showLoading: true
                });
                const overrideResponse = await doRestore(true);
                if (!overrideResponse.ok) {
                    throw new Error(`HTTP error! status: ${overrideResponse.status}`);
                }
                onRestoreSuccess();
                return;
            }
        }

        throw new Error(`HTTP error! status: ${response.status}`);
    } catch (error) {
        console.error('Failed to restore version:', error);
        updateRestoreDialog({
            version: { versionId },
            showError: true,
            errorMessage: error.message
        });
    }
}

/**
 * Show a specific view and update navigation state
 * @param {string} view - The view to show ('csv', 'svg', or 'versions')
 */
async function showView(view) {
    // #305: a screen with unsaved changes may ask the user to stay.
    if (!document.dispatchEvent(new CustomEvent('leaving-screen', { cancelable: true }))) return;

    logger.info('user', 'View changed', { view });

    // Get view elements
    const csvEditor = document.getElementById('csv-editor');
    const svgManager = document.getElementById('svg-manager');
    const versionHistory = document.getElementById('version-history');
    const userManagement = document.getElementById('user-management');
    const locationEditor = document.getElementById('location-editor');
    const mapEditor = document.getElementById('map-editor');
    const errorsDashboard = document.getElementById('errors-dashboard');

    // Get navigation elements
    const navCsv = document.getElementById('nav-csv');
    const navSvg = document.getElementById('nav-svg');
    const navVersions = document.getElementById('nav-versions');
    const navUsers = document.getElementById('nav-users');
    const navLocationEditor = document.getElementById('nav-location-editor');
    const navMapEditor = document.getElementById('nav-map-editor');
    const navErrors = document.getElementById('nav-errors');

    // Hide all views
    if (csvEditor) csvEditor.classList.add('hidden');
    if (svgManager) svgManager.classList.add('hidden');
    if (versionHistory) versionHistory.classList.add('hidden');
    if (userManagement) userManagement.classList.add('hidden');
    if (locationEditor) locationEditor.classList.add('hidden');
    if (mapEditor) mapEditor.classList.add('hidden');
    if (errorsDashboard) errorsDashboard.classList.add('hidden');

    // Remove active state from all nav tabs
    if (navCsv) {
        navCsv.classList.remove('active');
        navCsv.classList.add('border-transparent', 'text-gray-500');
    }
    if (navSvg) {
        navSvg.classList.remove('active');
        navSvg.classList.add('border-transparent', 'text-gray-500');
    }
    if (navVersions) {
        navVersions.classList.remove('active');
        navVersions.classList.add('border-transparent', 'text-gray-500');
    }
    if (navUsers) {
        navUsers.classList.remove('active');
        navUsers.classList.add('border-transparent', 'text-gray-500');
    }
    if (navLocationEditor) {
        navLocationEditor.classList.remove('active');
        navLocationEditor.classList.add('border-transparent', 'text-gray-500');
    }
    if (navMapEditor) {
        navMapEditor.classList.remove('active');
        navMapEditor.classList.add('border-transparent', 'text-gray-500');
    }
    if (navErrors) {
        navErrors.classList.remove('active');
        navErrors.classList.add('border-transparent', 'text-gray-500');
    }

    // Show selected view and update nav state
    switch (view) {
        case 'csv':
            if (csvEditor) {
                csvEditor.classList.remove('hidden');
                initCSVEditor();
            }
            if (navCsv) {
                navCsv.classList.add('active');
                navCsv.classList.remove('border-transparent', 'text-gray-500');
            }
            break;
        case 'svg':
            if (svgManager) {
                svgManager.classList.remove('hidden');
                initSVGManager();
            }
            if (navSvg) {
                navSvg.classList.add('active');
                navSvg.classList.remove('border-transparent', 'text-gray-500');
            }
            break;
        case 'versions':
            if (versionHistory) {
                versionHistory.classList.remove('hidden');
                initVersionHistory({
                    fileType: 'csv',
                    onPreview: handleVersionPreview,
                    onRestore: handleVersionRestore
                });
            }
            if (navVersions) {
                navVersions.classList.add('active');
                navVersions.classList.remove('border-transparent', 'text-gray-500');
            }
            break;
        case 'users':
            if (userManagement) {
                userManagement.classList.remove('hidden');
                initUserManagement();
            }
            if (navUsers) {
                navUsers.classList.add('active');
                navUsers.classList.remove('border-transparent', 'text-gray-500');
            }
            break;
        case 'location-editor':
            if (locationEditor) {
                locationEditor.classList.remove('hidden');
                initLocationEditor();
                // Initialize search box after location editor
                setTimeout(() => {
                    initSearchBox('search-box-container');
                }, 0);
            }
            if (navLocationEditor) {
                navLocationEditor.classList.add('active');
                navLocationEditor.classList.remove('border-transparent', 'text-gray-500');
            }
            break;
        case 'map-editor':
            if (mapEditor) {
                mapEditor.classList.remove('hidden');
                await initMapEditor();
            }
            if (navMapEditor) {
                navMapEditor.classList.add('active');
                navMapEditor.classList.remove('border-transparent', 'text-gray-500');
            }
            break;
        case 'errors':
            if (errorsDashboard) {
                errorsDashboard.classList.remove('hidden');
                initErrorsDashboard('errors-dashboard');
            }
            if (navErrors) {
                navErrors.classList.add('active');
                navErrors.classList.remove('border-transparent', 'text-gray-500');
            }
            break;
        default:
            console.warn(`Unknown view: ${view}`);
    }

    // Apply role-based UI visibility after view is rendered
    // Use setTimeout to ensure DOM is fully updated
    setTimeout(() => {
        authGuard.applyRoleBasedUI();
    }, 0);
}

/**
 * Show a toast notification
 * @param {string} message - The message to display
 * @param {string} type - The toast type ('success', 'error', 'info', 'warning')
 * @param {number} duration - Duration in milliseconds (default: 3000)
 */
export function showToast(message, type = 'info', duration = 3000) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;

    container.appendChild(toast);

    // Auto-remove after duration
    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateX(100%)';
        setTimeout(() => {
            toast.remove();
        }, 300);
    }, duration);
}

// Initialize the application when DOM is ready
init();
