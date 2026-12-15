import {
  createGroup,
  filterGroups,
  formatRelativeTime,
  getDisplayHost,
  getSafeFaviconUrl,
  loadGroups,
  loadUiPrefs,
  normalizeTab,
  saveGroups,
  saveUiPrefs,
  sortGroups,
} from './groups.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const state = {
  groups: [],
  currentTabs: [], // [{ tabId, title, url, favIconUrl, pinned }]
  selectedTabIds: new Set(),
  expandedGroupIds: new Set(),
  renamingGroupId: null,
  searchQuery: '',
  sortBy: 'newest',
  closeAfterSave: false,
  isSavePanelOpen: false,
  toastTimer: null,
  toastUndoHandler: null,
};

const els = {
  groupCountLabel: document.getElementById('group-count-label'),
  toggleSaveBtn: document.getElementById('toggle-save-btn'),
  toggleSaveLabel: document.getElementById('toggle-save-label'),
  savePanel: document.getElementById('save-panel'),
  saveForm: document.getElementById('save-form'),
  closeSavePanelBtn: document.getElementById('close-save-panel-btn'),
  groupNameInput: document.getElementById('group-name-input'),
  saveError: document.getElementById('save-error'),
  selectedTabsCount: document.getElementById('selected-tabs-count'),
  toggleSelectAllBtn: document.getElementById('toggle-select-all-btn'),
  currentTabsList: document.getElementById('current-tabs-list'),
  closeAfterSaveCheckbox: document.getElementById('close-after-save-checkbox'),
  cancelSaveBtn: document.getElementById('cancel-save-btn'),
  confirmSaveBtn: document.getElementById('confirm-save-btn'),
  searchInput: document.getElementById('search-input'),
  clearSearchBtn: document.getElementById('clear-search-btn'),
  sortSelect: document.getElementById('sort-select'),
  groupsList: document.getElementById('groups-list'),
  emptyState: document.getElementById('empty-state'),
  emptyTitle: document.getElementById('empty-title'),
  emptySubtitle: document.getElementById('empty-subtitle'),
  emptyActionBtn: document.getElementById('empty-action-btn'),
  toast: document.getElementById('toast'),
  toastMessage: document.getElementById('toast-message'),
  toastActionBtn: document.getElementById('toast-action-btn'),
};

function createSvgIcon(paths, viewBox = '0 0 16 16', className = 'icon') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', className);
  for (const def of paths) {
    const el = document.createElementNS(SVG_NS, def.tag || 'path');
    for (const [k, v] of Object.entries(def)) {
      if (k !== 'tag') {
        el.setAttribute(k, v);
      }
    }
    svg.appendChild(el);
  }
  return svg;
}

function createFallbackFavicon() {
  const span = document.createElement('span');
  span.className = 'tab-favicon-fallback';
  span.appendChild(
    createSvgIcon(
      [
        { tag: 'circle', cx: '8', cy: '8', r: '5.5', stroke: 'currentColor', 'stroke-width': '1.3', fill: 'none' },
        { tag: 'path', d: 'M2.8 8h10.4M8 2.5c1.6 1.6 2.3 3.5 2.3 5.5S9.6 11.9 8 13.5M8 2.5C6.4 4.1 5.7 6 5.7 8s.7 3.9 2.3 5.5', stroke: 'currentColor', 'stroke-width': '1.1', fill: 'none' },
      ],
      '0 0 16 16',
      'icon'
    )
  );
  return span;
}

function createFaviconElement(rawFaviconUrl) {
  const safeUrl = getSafeFaviconUrl(rawFaviconUrl);
  if (!safeUrl) {
    return createFallbackFavicon();
  }
  const img = document.createElement('img');
  img.className = 'tab-favicon';
  img.alt = '';
  img.src = safeUrl;
  img.addEventListener(
    'error',
    () => {
      if (img.parentNode) {
        img.parentNode.replaceChild(createFallbackFavicon(), img);
      }
    },
    { once: true }
  );
  return img;
}

function pluralize(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

function showToast(message, { undoLabel, onUndo, duration = 4500 } = {}) {
  if (state.toastTimer) {
    clearTimeout(state.toastTimer);
    state.toastTimer = null;
  }
  state.toastUndoHandler = onUndo || null;
  els.toastMessage.textContent = message;

  if (onUndo) {
    els.toastActionBtn.textContent = undoLabel || 'Undo';
    els.toastActionBtn.hidden = false;
  } else {
    els.toastActionBtn.hidden = true;
  }

  els.toast.hidden = false;
  state.toastTimer = setTimeout(() => {
    hideToast();
  }, duration);
}

function hideToast() {
  if (state.toastTimer) {
    clearTimeout(state.toastTimer);
    state.toastTimer = null;
  }
  state.toastUndoHandler = null;
  els.toast.hidden = true;
}

async function refreshCurrentWindowTabs() {
  const rawTabs = await chrome.tabs.query({ currentWindow: true });
  const mapped = [];
  for (const tab of rawTabs) {
    const normalized = normalizeTab(tab);
    if (normalized) {
      mapped.push({
        tabId: tab.id,
        ...normalized,
      });
    }
  }
  state.currentTabs = mapped;
  els.toggleSaveLabel.textContent = `Save Tabs (${mapped.length})`;
  return mapped;
}

function openSavePanel() {
  state.isSavePanelOpen = true;
  els.savePanel.hidden = false;
  els.saveError.hidden = true;
  els.groupNameInput.value = '';
  els.closeAfterSaveCheckbox.checked = state.closeAfterSave;

  refreshCurrentWindowTabs().then((tabs) => {
    state.selectedTabIds = new Set(tabs.map((t) => t.tabId));
    renderCurrentTabsPicker();
    els.groupNameInput.focus();
  });
}

function closeSavePanel() {
  state.isSavePanelOpen = false;
  els.savePanel.hidden = true;
  els.saveError.hidden = true;
}

function showSaveError(message) {
  els.saveError.textContent = message;
  els.saveError.hidden = false;
}

function updateTabPickerMeta() {
  const total = state.currentTabs.length;
  const selected = state.selectedTabIds.size;
  els.selectedTabsCount.textContent = `${selected} of ${total} ${total === 1 ? 'tab' : 'tabs'} selected`;
  els.toggleSelectAllBtn.textContent = selected === total && total > 0 ? 'Deselect all' : 'Select all';
  els.toggleSelectAllBtn.disabled = total === 0;
  els.confirmSaveBtn.disabled = selected === 0;
}

function renderCurrentTabsPicker() {
  els.currentTabsList.textContent = '';

  if (state.currentTabs.length === 0) {
    const li = document.createElement('li');
    li.className = 'tab-picker-item';
    li.textContent = 'No savable tabs found in this window.';
    els.currentTabsList.appendChild(li);
    updateTabPickerMeta();
    return;
  }

  for (const tab of state.currentTabs) {
    const li = document.createElement('li');
    li.className = 'tab-picker-item';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'tab-picker-checkbox';
    checkbox.checked = state.selectedTabIds.has(tab.tabId);
    checkbox.setAttribute('aria-label', `Select ${tab.title}`);

    const syncSelection = (checked) => {
      if (checked) {
        state.selectedTabIds.add(tab.tabId);
      } else {
        state.selectedTabIds.delete(tab.tabId);
      }
      els.saveError.hidden = true;
      updateTabPickerMeta();
    };

    checkbox.addEventListener('change', () => {
      syncSelection(checkbox.checked);
    });

    li.addEventListener('click', (event) => {
      if (event.target === checkbox) {
        return;
      }
      checkbox.checked = !checkbox.checked;
      syncSelection(checkbox.checked);
    });

    const favicon = createFaviconElement(tab.favIconUrl);

    const info = document.createElement('div');
    info.className = 'tab-picker-info';

    const titleSpan = document.createElement('span');
    titleSpan.className = 'tab-picker-title';
    titleSpan.textContent = tab.title;
    titleSpan.title = tab.title;

    const hostSpan = document.createElement('span');
    hostSpan.className = 'tab-picker-host';
    hostSpan.textContent = getDisplayHost(tab.url);
    hostSpan.title = tab.url;

    info.appendChild(titleSpan);
    info.appendChild(hostSpan);

    li.appendChild(checkbox);
    li.appendChild(favicon);
    li.appendChild(info);

    if (tab.pinned) {
      const pin = document.createElement('span');
      pin.className = 'pin-badge';
      pin.textContent = 'Pinned';
      li.appendChild(pin);
    }

    els.currentTabsList.appendChild(li);
  }

  updateTabPickerMeta();
}

async function handleSaveGroupSubmit(event) {
  event.preventDefault();
  els.saveError.hidden = true;

  const selectedTabs = state.currentTabs.filter((tab) => state.selectedTabIds.has(tab.tabId));

  let newGroup;
  try {
    newGroup = createGroup({
      name: els.groupNameInput.value,
      tabs: selectedTabs,
    });
  } catch (error) {
    showSaveError(error.message);
    if (!els.groupNameInput.value.trim()) {
      els.groupNameInput.focus();
    }
    return;
  }

  els.confirmSaveBtn.disabled = true;

  try {
    const nextGroups = [newGroup, ...state.groups];
    await saveGroups(nextGroups);
    state.groups = nextGroups;

    const shouldCloseTabs = els.closeAfterSaveCheckbox.checked;
    if (shouldCloseTabs && selectedTabs.length > 0) {
      const allWindowTabs = await chrome.tabs.query({ currentWindow: true });
      const idsToClose = selectedTabs
        .map((t) => t.tabId)
        .filter((id) => typeof id === 'number');

      if (idsToClose.length > 0) {
        if (idsToClose.length >= allWindowTabs.length) {
          // Keep the Chrome window open when closing every tab in it
          await chrome.tabs.create({ active: false });
        }
        await chrome.tabs.remove(idsToClose);
      }
    }

    closeSavePanel();
    await refreshCurrentWindowTabs();
    renderGroups();
    showToast(`Saved "${newGroup.name}" (${pluralize(newGroup.tabs.length, 'tab')})`);
  } catch (error) {
    showSaveError(error?.message || 'Failed to save tab group.');
  } finally {
    els.confirmSaveBtn.disabled = false;
  }
}

async function handleRestoreGroup(group) {
  if (!group || !Array.isArray(group.tabs) || group.tabs.length === 0) {
    return;
  }

  let openedCount = 0;
  for (const tab of group.tabs) {
    try {
      await chrome.tabs.create({
        url: tab.url,
        pinned: Boolean(tab.pinned),
        active: false,
      });
      openedCount += 1;
    } catch {
      // Skip any malformed or blocked URL without aborting remaining tabs
    }
  }

  await refreshCurrentWindowTabs();
  if (openedCount > 0) {
    showToast(`Restored ${pluralize(openedCount, 'tab')} from "${group.name}"`);
  } else {
    showToast(`Could not restore tabs from "${group.name}"`);
  }
}

async function handleOpenSingleTab(tab, openInBackground) {
  try {
    await chrome.tabs.create({
      url: tab.url,
      pinned: Boolean(tab.pinned),
      active: !openInBackground,
    });
    if (openInBackground) {
      await refreshCurrentWindowTabs();
      showToast(`Opened "${tab.title}" in background`);
    }
  } catch {
    showToast('Unable to open that tab URL.');
  }
}

async function handleRenameGroup(groupId, nextNameRaw) {
  const nextName = nextNameRaw.trim();
  if (!nextName) {
    return false;
  }

  const nextGroups = state.groups.map((g) =>
    g.id === groupId ? { ...g, name: nextName, updatedAt: Date.now() } : g
  );
  await saveGroups(nextGroups);
  state.groups = nextGroups;
  state.renamingGroupId = null;
  renderGroups();
  showToast(`Renamed group to "${nextName}"`);
  return true;
}

async function handleDeleteGroup(group) {
  const previousGroups = [...state.groups];
  const nextGroups = state.groups.filter((g) => g.id !== group.id);
  await saveGroups(nextGroups);
  state.groups = nextGroups;
  state.expandedGroupIds.delete(group.id);
  if (state.renamingGroupId === group.id) {
    state.renamingGroupId = null;
  }
  renderGroups();

  showToast(`Deleted "${group.name}"`, {
    undoLabel: 'Undo',
    duration: 5000,
    onUndo: async () => {
      await saveGroups(previousGroups);
      state.groups = previousGroups;
      renderGroups();
      hideToast();
    },
  });
}

async function handleRemoveTabFromGroup(group, tabIndex) {
  const previousGroups = state.groups.map((g) => ({
    ...g,
    tabs: [...g.tabs],
  }));

  if (group.tabs.length <= 1) {
    await handleDeleteGroup(group);
    return;
  }

  const removedTab = group.tabs[tabIndex];
  const nextGroups = state.groups.map((g) => {
    if (g.id !== group.id) {
      return g;
    }
    const nextTabs = g.tabs.filter((_, idx) => idx !== tabIndex);
    return { ...g, tabs: nextTabs, updatedAt: Date.now() };
  });

  await saveGroups(nextGroups);
  state.groups = nextGroups;
  renderGroups();

  showToast(`Removed "${removedTab.title}"`, {
    undoLabel: 'Undo',
    duration: 5000,
    onUndo: async () => {
      await saveGroups(previousGroups);
      state.groups = previousGroups;
      renderGroups();
      hideToast();
    },
  });
}

function renderGroupCard(entry) {
  const { group, matchedByName, matchedTabCount } = entry;
  const isExpanded = state.expandedGroupIds.has(group.id);
  const isRenaming = state.renamingGroupId === group.id;

  const li = document.createElement('li');
  li.className = `group-card${isExpanded ? ' expanded' : ''}`;

  const header = document.createElement('div');
  header.className = 'group-card-header';

  const expandBtn = document.createElement('button');
  expandBtn.type = 'button';
  expandBtn.className = 'expand-btn';
  expandBtn.setAttribute('aria-expanded', String(isExpanded));
  expandBtn.setAttribute('aria-label', isExpanded ? `Collapse ${group.name}` : `Expand ${group.name}`);
  expandBtn.title = isExpanded ? 'Hide tabs' : 'Show saved tabs';
  expandBtn.appendChild(
    createSvgIcon([
      {
        d: 'M6 4l4 4-4 4',
        stroke: 'currentColor',
        'stroke-width': '1.7',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        fill: 'none',
      },
    ])
  );

  const toggleExpand = () => {
    if (state.expandedGroupIds.has(group.id)) {
      state.expandedGroupIds.delete(group.id);
    } else {
      state.expandedGroupIds.add(group.id);
    }
    renderGroups();
  };

  expandBtn.addEventListener('click', toggleExpand);
  header.appendChild(expandBtn);

  if (isRenaming) {
    const renameForm = document.createElement('form');
    renameForm.className = 'rename-form';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'rename-input';
    input.value = group.name;
    input.maxLength = 120;
    input.setAttribute('aria-label', 'Rename tab group');

    const saveRenameBtn = document.createElement('button');
    saveRenameBtn.type = 'submit';
    saveRenameBtn.className = 'btn btn-primary btn-sm';
    saveRenameBtn.textContent = 'Save';

    const cancelRenameBtn = document.createElement('button');
    cancelRenameBtn.type = 'button';
    cancelRenameBtn.className = 'btn btn-ghost btn-sm';
    cancelRenameBtn.textContent = 'Cancel';
    cancelRenameBtn.addEventListener('click', () => {
      state.renamingGroupId = null;
      renderGroups();
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        state.renamingGroupId = null;
        renderGroups();
      }
    });

    renameForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const ok = await handleRenameGroup(group.id, input.value);
      if (!ok) {
        input.focus();
      }
    });

    renameForm.appendChild(input);
    renameForm.appendChild(saveRenameBtn);
    renameForm.appendChild(cancelRenameBtn);
    header.appendChild(renameForm);

    queueMicrotask(() => {
      input.focus();
      input.select();
    });
  } else {
    const main = document.createElement('div');
    main.className = 'group-main';
    main.addEventListener('click', toggleExpand);

    const nameRow = document.createElement('div');
    nameRow.className = 'group-name-row';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'group-name';
    nameSpan.textContent = group.name;
    nameSpan.title = group.name;
    nameRow.appendChild(nameSpan);

    const meta = document.createElement('div');
    meta.className = 'group-meta';

    const tabCountSpan = document.createElement('span');
    tabCountSpan.textContent = pluralize(group.tabs.length, 'tab');
    meta.appendChild(tabCountSpan);

    const dot = document.createElement('span');
    dot.textContent = '·';
    dot.setAttribute('aria-hidden', 'true');
    meta.appendChild(dot);

    const timeSpan = document.createElement('span');
    timeSpan.textContent = formatRelativeTime(group.createdAt);
    timeSpan.title = new Date(group.createdAt).toLocaleString();
    meta.appendChild(timeSpan);

    if (state.searchQuery.trim() && matchedTabCount > 0 && !matchedByName) {
      const matchBadge = document.createElement('span');
      matchBadge.className = 'match-badge';
      matchBadge.textContent = `${matchedTabCount} tab ${matchedTabCount === 1 ? 'match' : 'matches'}`;
      meta.appendChild(matchBadge);
    }

    main.appendChild(nameRow);
    main.appendChild(meta);
    header.appendChild(main);

    const actions = document.createElement('div');
    actions.className = 'group-actions';

    const restoreBtn = document.createElement('button');
    restoreBtn.type = 'button';
    restoreBtn.className = 'btn btn-secondary btn-sm';
    restoreBtn.textContent = 'Restore';
    restoreBtn.title = `Open all ${pluralize(group.tabs.length, 'tab')} in this window`;
    restoreBtn.addEventListener('click', () => handleRestoreGroup(group));

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'icon-btn';
    renameBtn.title = 'Rename group';
    renameBtn.setAttribute('aria-label', `Rename ${group.name}`);
    renameBtn.appendChild(
      createSvgIcon([
        {
          d: 'M11.3 2.7a1.5 1.5 0 0 1 2.1 2.1L5.8 12.4l-3 .9.9-3 7.6-7.6z',
          stroke: 'currentColor',
          'stroke-width': '1.35',
          'stroke-linejoin': 'round',
          fill: 'none',
        },
      ])
    );
    renameBtn.addEventListener('click', () => {
      state.renamingGroupId = group.id;
      renderGroups();
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'icon-btn danger';
    deleteBtn.title = 'Delete group';
    deleteBtn.setAttribute('aria-label', `Delete ${group.name}`);
    deleteBtn.appendChild(
      createSvgIcon([
        {
          d: 'M3 4.5h10M6 4.5V3.3a.8.8 0 0 1 .8-.8h2.4a.8.8 0 0 1 .8.8v1.2M4.5 4.5l.7 8.2a1 1 0 0 0 1 .9h3.6a1 1 0 0 0 1-.9l.7-8.2',
          stroke: 'currentColor',
          'stroke-width': '1.35',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          fill: 'none',
        },
      ])
    );
    deleteBtn.addEventListener('click', () => handleDeleteGroup(group));

    actions.appendChild(restoreBtn);
    actions.appendChild(renameBtn);
    actions.appendChild(deleteBtn);
    header.appendChild(actions);
  }

  li.appendChild(header);

  if (isExpanded) {
    const tabsList = document.createElement('ul');
    tabsList.className = 'group-tabs-list';

    group.tabs.forEach((tab, index) => {
      const row = document.createElement('li');
      row.className = 'group-tab-row';

      const linkBtn = document.createElement('button');
      linkBtn.type = 'button';
      linkBtn.className = 'group-tab-link';
      linkBtn.title = `${tab.title}\n${tab.url}`;
      linkBtn.addEventListener('click', (event) => {
        const background = event.ctrlKey || event.metaKey || event.shiftKey;
        handleOpenSingleTab(tab, background);
      });
      linkBtn.addEventListener('auxclick', (event) => {
        if (event.button === 1) {
          event.preventDefault();
          handleOpenSingleTab(tab, true);
        }
      });

      linkBtn.appendChild(createFaviconElement(tab.favIconUrl));

      const textWrap = document.createElement('div');
      textWrap.className = 'group-tab-text';

      const titleEl = document.createElement('span');
      titleEl.className = 'group-tab-title';
      titleEl.textContent = tab.title;

      const urlEl = document.createElement('span');
      urlEl.className = 'group-tab-url';
      urlEl.textContent = getDisplayHost(tab.url);

      textWrap.appendChild(titleEl);
      textWrap.appendChild(urlEl);
      linkBtn.appendChild(textWrap);

      if (tab.pinned) {
        const pin = document.createElement('span');
        pin.className = 'pin-badge';
        pin.textContent = 'Pinned';
        linkBtn.appendChild(pin);
      }

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'icon-btn danger remove-tab-btn';
      removeBtn.title = 'Remove tab from group';
      removeBtn.setAttribute('aria-label', `Remove ${tab.title} from ${group.name}`);
      removeBtn.appendChild(
        createSvgIcon([
          {
            d: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
            stroke: 'currentColor',
            'stroke-width': '1.6',
            'stroke-linecap': 'round',
            fill: 'none',
          },
        ])
      );
      removeBtn.addEventListener('click', () => handleRemoveTabFromGroup(group, index));

      row.appendChild(linkBtn);
      row.appendChild(removeBtn);
      tabsList.appendChild(row);
    });

    li.appendChild(tabsList);
  }

  return li;
}

function renderGroups() {
  const totalCount = state.groups.length;
  els.groupCountLabel.textContent = `${pluralize(totalCount, 'saved group')}`;

  const filtered = filterGroups(state.groups, state.searchQuery);
  const sorted = sortGroups(filtered, state.sortBy);

  els.groupsList.textContent = '';

  if (sorted.length === 0) {
    els.emptyState.hidden = false;
    if (totalCount === 0) {
      els.emptyTitle.textContent = 'No saved tab groups yet';
      els.emptySubtitle.textContent =
        'Click Save Tabs above to name and save loaded tabs from this window.';
      els.emptyActionBtn.hidden = true;
    } else {
      els.emptyTitle.textContent = 'No matching tab groups';
      els.emptySubtitle.textContent = `No saved groups or tabs matched "${state.searchQuery.trim()}".`;
      els.emptyActionBtn.hidden = false;
    }
    return;
  }

  els.emptyState.hidden = true;

  const fragment = document.createDocumentFragment();
  for (const entry of sorted) {
    fragment.appendChild(renderGroupCard(entry));
  }
  els.groupsList.appendChild(fragment);
}

function bindEvents() {
  els.toggleSaveBtn.addEventListener('click', () => {
    if (state.isSavePanelOpen) {
      closeSavePanel();
    } else {
      openSavePanel();
    }
  });

  els.closeSavePanelBtn.addEventListener('click', closeSavePanel);
  els.cancelSaveBtn.addEventListener('click', closeSavePanel);

  els.saveForm.addEventListener('submit', handleSaveGroupSubmit);

  els.groupNameInput.addEventListener('input', () => {
    els.saveError.hidden = true;
  });

  els.groupNameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeSavePanel();
    }
  });

  els.toggleSelectAllBtn.addEventListener('click', () => {
    const allSelected =
      state.currentTabs.length > 0 && state.selectedTabIds.size === state.currentTabs.length;
    if (allSelected) {
      state.selectedTabIds.clear();
    } else {
      state.selectedTabIds = new Set(state.currentTabs.map((t) => t.tabId));
    }
    els.saveError.hidden = true;
    renderCurrentTabsPicker();
  });

  els.closeAfterSaveCheckbox.addEventListener('change', () => {
    state.closeAfterSave = els.closeAfterSaveCheckbox.checked;
    saveUiPrefs({ closeAfterSave: state.closeAfterSave });
  });

  els.searchInput.addEventListener('input', () => {
    state.searchQuery = els.searchInput.value;
    els.clearSearchBtn.hidden = state.searchQuery.length === 0;
    renderGroups();
  });

  els.clearSearchBtn.addEventListener('click', () => {
    state.searchQuery = '';
    els.searchInput.value = '';
    els.clearSearchBtn.hidden = true;
    renderGroups();
    els.searchInput.focus();
  });

  els.emptyActionBtn.addEventListener('click', () => {
    state.searchQuery = '';
    els.searchInput.value = '';
    els.clearSearchBtn.hidden = true;
    renderGroups();
    els.searchInput.focus();
  });

  els.sortSelect.addEventListener('change', () => {
    state.sortBy = els.sortSelect.value;
    saveUiPrefs({ sortBy: state.sortBy });
    renderGroups();
  });

  els.toastActionBtn.addEventListener('click', () => {
    if (typeof state.toastUndoHandler === 'function') {
      state.toastUndoHandler();
    }
  });
}

async function init() {
  bindEvents();
  const [groups, prefs] = await Promise.all([
    loadGroups(),
    loadUiPrefs(),
    refreshCurrentWindowTabs(),
  ]);

  state.groups = groups;
  state.sortBy = prefs.sortBy || 'newest';
  state.closeAfterSave = Boolean(prefs.closeAfterSave);

  els.sortSelect.value = state.sortBy;
  els.closeAfterSaveCheckbox.checked = state.closeAfterSave;

  renderGroups();
}

init();
