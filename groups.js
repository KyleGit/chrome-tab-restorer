export const STORAGE_KEYS = {
  GROUPS: 'tabGroups',
  PREFS: 'uiPrefs',
};

export const SORT_OPTIONS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'name-asc', label: 'Name (A → Z)' },
  { value: 'name-desc', label: 'Name (Z → A)' },
  { value: 'tabs-desc', label: 'Most tabs' },
  { value: 'tabs-asc', label: 'Fewest tabs' },
];

export const DEFAULT_PREFS = {
  sortBy: 'newest',
  closeAfterSave: false,
};

/**
 * Extracts a safe favicon URL usable inside an extension popup.
 */
export function getSafeFaviconUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return '';
  }
  const trimmed = rawUrl.trim();
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('data:image/')
  ) {
    return trimmed;
  }
  return '';
}

/**
 * Produces a concise hostname or readable URL label for display.
 */
export function getDisplayHost(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) {
    return '';
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.hostname.replace(/^www\./, '');
    }
    return rawUrl;
  } catch {
    return rawUrl;
  }
}

/**
 * Normalizes a Chrome tab object (or saved tab object) into a storable tab record.
 * Returns null if the tab has no usable URL.
 */
export function normalizeTab(rawTab) {
  if (!rawTab || typeof rawTab !== 'object') {
    return null;
  }
  const url = (rawTab.url || rawTab.pendingUrl || '').trim();
  if (!url || url.toLowerCase().startsWith('javascript:')) {
    return null;
  }
  const title = (rawTab.title || '').trim() || getDisplayHost(url) || url;
  return {
    title,
    url,
    favIconUrl: getSafeFaviconUrl(rawTab.favIconUrl),
    pinned: Boolean(rawTab.pinned),
  };
}

/**
 * Generates a unique group ID using Web Crypto with a fallback.
 */
export function generateGroupId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `grp_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Creates a validated tab group object.
 */
export function createGroup({ name, tabs, now = Date.now(), id = generateGroupId() }) {
  const trimmedName = typeof name === 'string' ? name.trim() : '';
  if (!trimmedName) {
    throw new Error('Please enter a name for this tab group.');
  }

  const normalizedTabs = Array.isArray(tabs)
    ? tabs.map(normalizeTab).filter(Boolean)
    : [];

  if (normalizedTabs.length === 0) {
    throw new Error('Please select at least one tab to save.');
  }

  return {
    id,
    name: trimmedName,
    createdAt: now,
    updatedAt: now,
    tabs: normalizedTabs,
  };
}

/**
 * Filters groups by a search query across group names, tab titles, and tab URLs.
 * Multi-word queries require every token to match somewhere in the group.
 * Returns entries of { group, matchedByName, matchedTabCount }.
 */
export function filterGroups(groups, query) {
  const list = Array.isArray(groups) ? groups : [];
  const trimmed = typeof query === 'string' ? query.trim().toLowerCase() : '';

  if (!trimmed) {
    return list.map((group) => ({
      group,
      matchedByName: false,
      matchedTabCount: 0,
    }));
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const results = [];

  for (const group of list) {
    const nameLower = (group.name || '').toLowerCase();
    const tabs = Array.isArray(group.tabs) ? group.tabs : [];

    const matchedByName = tokens.every((token) => nameLower.includes(token));

    let matchedTabCount = 0;
    for (const tab of tabs) {
      const tabHaystack = `${tab.title || ''} ${tab.url || ''}`.toLowerCase();
      if (tokens.every((token) => tabHaystack.includes(token))) {
        matchedTabCount += 1;
      }
    }

    // Also allow tokens split across group name and tabs (e.g. "work github")
    let matchedCombined = matchedByName || matchedTabCount > 0;
    if (!matchedCombined && tokens.length > 1) {
      const combined = `${nameLower} ${tabs
        .map((t) => `${t.title || ''} ${t.url || ''}`)
        .join(' ')
        .toLowerCase()}`;
      matchedCombined = tokens.every((token) => combined.includes(token));
    }

    if (matchedCombined) {
      results.push({
        group,
        matchedByName,
        matchedTabCount,
      });
    }
  }

  return results;
}

/**
 * Sorts an array of group objects (or filter result entries containing `.group`).
 * Returns a new sorted array without mutating the input.
 */
export function sortGroups(items, sortBy = 'newest') {
  const copy = Array.isArray(items) ? [...items] : [];
  const unwrap = (item) => (item && item.group ? item.group : item);

  const compareName = (a, b) =>
    (a.name || '').localeCompare(b.name || '', undefined, {
      sensitivity: 'base',
      numeric: true,
    });

  copy.sort((itemA, itemB) => {
    const a = unwrap(itemA);
    const b = unwrap(itemB);
    const createdA = Number(a.createdAt) || 0;
    const createdB = Number(b.createdAt) || 0;
    const tabsA = Array.isArray(a.tabs) ? a.tabs.length : 0;
    const tabsB = Array.isArray(b.tabs) ? b.tabs.length : 0;

    switch (sortBy) {
      case 'oldest':
        return createdA - createdB || compareName(a, b);
      case 'name-asc':
        return compareName(a, b) || createdB - createdA;
      case 'name-desc':
        return compareName(b, a) || createdB - createdA;
      case 'tabs-desc':
        return tabsB - tabsA || createdB - createdA;
      case 'tabs-asc':
        return tabsA - tabsB || createdB - createdA;
      case 'newest':
      default:
        return createdB - createdA || compareName(a, b);
    }
  });

  return copy;
}

/**
 * Formats a timestamp as a concise relative string or short calendar date.
 */
export function formatRelativeTime(timestamp, now = Date.now()) {
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || ts <= 0) {
    return '';
  }
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 60) {
    return 'Just now';
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return `${diffMin}m ago`;
  }
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    return `${diffHr}h ago`;
  }
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) {
    return `${diffDay}d ago`;
  }
  try {
    return new Date(ts).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: new Date(ts).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric',
    });
  } catch {
    return new Date(ts).toISOString().slice(0, 10);
  }
}

/**
 * Loads all saved tab groups from chrome.storage.local.
 */
export async function loadGroups() {
  const data = await chrome.storage.local.get({ [STORAGE_KEYS.GROUPS]: [] });
  const raw = data[STORAGE_KEYS.GROUPS];
  return Array.isArray(raw) ? raw : [];
}

/**
 * Persists all saved tab groups to chrome.storage.local.
 */
export async function saveGroups(groups) {
  await chrome.storage.local.set({ [STORAGE_KEYS.GROUPS]: groups });
}

/**
 * Loads saved UI preferences from chrome.storage.local.
 */
export async function loadUiPrefs() {
  const data = await chrome.storage.local.get({ [STORAGE_KEYS.PREFS]: DEFAULT_PREFS });
  return {
    ...DEFAULT_PREFS,
    ...(data[STORAGE_KEYS.PREFS] || {}),
  };
}

/**
 * Persists UI preferences to chrome.storage.local.
 */
export async function saveUiPrefs(partialPrefs) {
  const current = await loadUiPrefs();
  const next = { ...current, ...partialPrefs };
  await chrome.storage.local.set({ [STORAGE_KEYS.PREFS]: next });
  return next;
}
