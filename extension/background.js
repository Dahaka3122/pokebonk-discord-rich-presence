// Service worker: forwards the active game tab state to the local helper (Node).
const HELPER_URL = 'http://127.0.0.1:8765/state';
const tabStates = new Map(); // tabId -> { state, ts, key, changedSeq }
let activeTabId = null;
let changeSeq = 0;

function post(payload) {
  fetch(HELPER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify(payload),
  }).catch(() => {
    // Helper is not running - ignore, we retry on the next change.
  });
}

function stateRank(state) {
  if (!state) return 0;
  if (state.screen === 'game' || state.screen === 'td') {
    return state.phase === 'running' ? 3 : 2;
  }
  return 1;
}

function stateKey(state) {
  return JSON.stringify(state ? { ...state, runMs: null } : null);
}

function pickBestTab() {
  let bestId = null;
  let best = null;
  for (const [id, entry] of tabStates) {
    if (!best) {
      bestId = id;
      best = entry;
      continue;
    }
    const r = stateRank(entry.state);
    const br = stateRank(best.state);
    if (r > br || (r === br && entry.changedSeq > best.changedSeq)) {
      bestId = id;
      best = entry;
    }
  }
  return best ? { tabId: bestId, ...best } : null;
}

function removeTab(tabId) {
  if (!tabStates.delete(tabId)) return;
  if (tabStates.size === 0) {
    activeTabId = null;
    post({ state: null, clear: true, ts: Date.now() });
    return;
  }
  if (tabId !== activeTabId) return;
  const next = pickBestTab();
  activeTabId = next ? next.tabId : null;
  if (next) post({ state: next.state, ts: Date.now() });
}

if (chrome.tabs && chrome.tabs.onRemoved) {
  chrome.tabs.onRemoved.addListener(removeTab);
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  const tabId = sender && sender.tab && typeof sender.tab.id === 'number' ? sender.tab.id : -1;
  if (msg && msg.type === 'closed') {
    removeTab(tabId);
    return;
  }
  if (!msg || msg.type !== 'state') return;

  const now = Date.now();
  const key = stateKey(msg.state);
  const prev = tabStates.get(tabId);
  const changedSeq = !prev || prev.key !== key ? ++changeSeq : prev.changedSeq;
  tabStates.set(tabId, { state: msg.state, ts: msg.ts || now, key, changedSeq });

  const best = pickBestTab();
  if (!best) return;
  if (best.tabId === tabId || best.tabId !== activeTabId) {
    activeTabId = best.tabId;
    post({ state: best.state, ts: best.tabId === tabId ? best.ts : now });
  }
});
