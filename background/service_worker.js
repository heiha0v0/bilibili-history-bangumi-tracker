/**
 * Background Service Worker (Manifest V3) — Clean V2 Architecture.
 *
 * Responsibilities:
 * 1. Serialize all chrome.storage.local read-modify-write transactions via
 *    navigator.locks ('watch_logs_lock') + in-process serial promise queue.
 * 2. Normalize cover URLs (http:// and // -> https://) and validate records.
 * 3. Support merge/overwrite JSON import with optional proximity deduplication.
 * 4. Proxy credentialed Bilibili API fetches (season fallback & history backfill).
 * 5. Open or focus the standalone stats dashboard tab.
 */
importScripts('../shared/constants.js');

const {
  DEFAULT_SETTINGS,
  STORAGE_KEYS,
  MSG_TYPES,
  SEASON_TYPE_MAP,
  getSeasonTypeLabel,
  normalizeCoverUrl,
  sanitizeSettings,
  sanitizeWatchLog
} = self.BiliTrackerShared;

const LOCK_NAME = 'watch_logs_lock';
let serialQueue = Promise.resolve();

function withStorageLock(taskFn) {
  const run = async () => {
    if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
      return navigator.locks.request(LOCK_NAME, async () => taskFn());
    }
    return taskFn();
  };
  const next = serialQueue.then(run, run);
  serialQueue = next.catch(() => {});
  return next;
}

function storageGet(keys) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(keys, (res) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(res || {});
    });
  });
}

function storageSet(patch) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.set(patch, () => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve();
    });
  });
}

async function ensureInitialized() {
  return withStorageLock(async () => {
    const data = await storageGet([STORAGE_KEYS.SETTINGS, STORAGE_KEYS.WATCH_LOGS]);
    const patch = {};
    patch[STORAGE_KEYS.SETTINGS] = sanitizeSettings(data[STORAGE_KEYS.SETTINGS] || DEFAULT_SETTINGS);
    if (!Array.isArray(data[STORAGE_KEYS.WATCH_LOGS])) {
      patch[STORAGE_KEYS.WATCH_LOGS] = [];
    }
    await storageSet(patch);
  });
}

chrome.runtime.onInstalled.addListener(() => {
  ensureInitialized().catch(() => {});
});

// -----------------------------------------------------------------------------
// Message Handlers
// -----------------------------------------------------------------------------

async function handleRecordWatchLog(raw) {
  return withStorageLock(async () => {
    const epId = String(raw?.ep_id || '').trim();
    if (!epId) return { ok: false, error: 'missing ep_id' };

    const data = await storageGet([STORAGE_KEYS.WATCH_LOGS]);
    const logs = Array.isArray(data[STORAGE_KEYS.WATCH_LOGS]) ? data[STORAGE_KEYS.WATCH_LOGS].slice() : [];

    const finishedAt = Math.round(Number(raw?.finished_at) || Date.now());
    const seasonId = String(raw?.season_id || '').trim() || `ep_${epId}`;
    const seasonTypeNum = Number(raw?.season_type);
    const seasonType = SEASON_TYPE_MAP[seasonTypeNum] ? seasonTypeNum : 0;
    const mediaType = getSeasonTypeLabel(seasonType, raw?.media_type);

    const existingIds = new Set(logs.map((item) => item && item.log_id));
    let logId = `${finishedAt}_ep${epId}`;
    if (existingIds.has(logId)) {
      logId = `${logId}_${Math.random().toString(36).slice(2, 6)}`;
    }

    const entry = {
      log_id: logId,
      season_id: seasonId,
      ep_id: epId,
      season_type: seasonType,
      media_type: mediaType,
      season_title: String(raw?.season_title || '未知影视/番剧').trim(),
      ep_title: String(raw?.ep_title || (seasonType === 2 ? '正片' : `ep${epId}`)).trim(),
      cover: normalizeCoverUrl(raw?.cover),
      finished_at: finishedAt
    };

    logs.push(entry);
    await storageSet({ [STORAGE_KEYS.WATCH_LOGS]: logs });

    let epWatchCount = 0;
    let seasonWatchCount = 0;
    for (let i = 0; i < logs.length; i++) {
      const item = logs[i];
      if (!item) continue;
      if (item.ep_id === entry.ep_id) epWatchCount++;
      if (item.season_id === entry.season_id) seasonWatchCount++;
    }

    return { ok: true, log: entry, epWatchCount, seasonWatchCount };
  });
}

async function handleGetState() {
  const data = await storageGet([STORAGE_KEYS.SETTINGS, STORAGE_KEYS.WATCH_LOGS]);
  return {
    ok: true,
    settings: sanitizeSettings(data[STORAGE_KEYS.SETTINGS]),
    watch_logs: Array.isArray(data[STORAGE_KEYS.WATCH_LOGS]) ? data[STORAGE_KEYS.WATCH_LOGS] : []
  };
}

async function handleUpdateSettings(rawSettings) {
  return withStorageLock(async () => {
    const clean = sanitizeSettings(rawSettings);
    await storageSet({ [STORAGE_KEYS.SETTINGS]: clean });
    return { ok: true, settings: clean };
  });
}

async function handleDeleteWatchLog(logId) {
  return withStorageLock(async () => {
    const target = String(logId || '');
    if (!target) return { ok: false, error: 'missing log_id' };
    const data = await storageGet([STORAGE_KEYS.WATCH_LOGS]);
    const logs = Array.isArray(data[STORAGE_KEYS.WATCH_LOGS]) ? data[STORAGE_KEYS.WATCH_LOGS] : [];
    const nextLogs = logs.filter((item) => item && item.log_id !== target);
    await storageSet({ [STORAGE_KEYS.WATCH_LOGS]: nextLogs });
    return { ok: true, removed: logs.length - nextLogs.length, total: nextLogs.length };
  });
}

async function handleDeleteSeasonLogs(seasonId) {
  return withStorageLock(async () => {
    const target = String(seasonId || '');
    if (!target) return { ok: false, error: 'missing season_id' };
    const data = await storageGet([STORAGE_KEYS.WATCH_LOGS]);
    const logs = Array.isArray(data[STORAGE_KEYS.WATCH_LOGS]) ? data[STORAGE_KEYS.WATCH_LOGS] : [];
    const nextLogs = logs.filter((item) => item && item.season_id !== target);
    await storageSet({ [STORAGE_KEYS.WATCH_LOGS]: nextLogs });
    return { ok: true, removed: logs.length - nextLogs.length, total: nextLogs.length };
  });
}

async function handleClearAllLogs() {
  return withStorageLock(async () => {
    await storageSet({ [STORAGE_KEYS.WATCH_LOGS]: [] });
    return { ok: true, total: 0 };
  });
}

async function handleImportData({ mode, payload, importSettings }) {
  return withStorageLock(async () => {
    if (!payload || typeof payload !== 'object') {
      return { ok: false, error: '无效的 JSON 数据结构' };
    }

    const rawLogs = Array.isArray(payload.watch_logs)
      ? payload.watch_logs
      : Array.isArray(payload)
        ? payload
        : null;

    if (!rawLogs) {
      return { ok: false, error: '未在文件中找到 watch_logs 数组' };
    }

    const incoming = [];
    for (let i = 0; i < rawLogs.length; i++) {
      const clean = sanitizeWatchLog(rawLogs[i]);
      if (clean) incoming.push(clean);
    }

    const current = await storageGet([STORAGE_KEYS.WATCH_LOGS]);
    const existing = Array.isArray(current[STORAGE_KEYS.WATCH_LOGS]) ? current[STORAGE_KEYS.WATCH_LOGS] : [];

    let finalLogs;
    let added = 0;

    if (mode === 'overwrite') {
      const seen = new Set();
      finalLogs = [];
      for (let i = 0; i < incoming.length; i++) {
        const item = incoming[i];
        if (!seen.has(item.log_id)) {
          seen.add(item.log_id);
          finalLogs.push(item);
        }
      }
      added = finalLogs.length;
    } else {
      const dedupWindowMs = Math.max(0, Number(payload._dedupWindowMs) || 0);
      const seen = new Set(existing.map((item) => item && item.log_id));
      finalLogs = existing.slice();

      const hasNearDup = (cand) => {
        if (!dedupWindowMs) return false;
        for (let j = 0; j < finalLogs.length; j++) {
          const ex = finalLogs[j];
          if (
            ex &&
            ex.ep_id === cand.ep_id &&
            Math.abs((ex.finished_at || 0) - (cand.finished_at || 0)) <= dedupWindowMs
          ) {
            return true;
          }
        }
        return false;
      };

      for (let i = 0; i < incoming.length; i++) {
        const item = incoming[i];
        if (!seen.has(item.log_id) && !hasNearDup(item)) {
          seen.add(item.log_id);
          finalLogs.push(item);
          added++;
        }
      }
    }

    finalLogs.sort((a, b) => (a.finished_at || 0) - (b.finished_at || 0));

    const patch = { [STORAGE_KEYS.WATCH_LOGS]: finalLogs };
    if (importSettings && payload.settings && typeof payload.settings === 'object') {
      patch[STORAGE_KEYS.SETTINGS] = sanitizeSettings(payload.settings);
    }

    await storageSet(patch);
    return { ok: true, added, skipped: incoming.length - added, total: finalLogs.length };
  });
}

async function handleOpenStatsPage() {
  const statsUrl = chrome.runtime.getURL('stats/stats.html');
  try {
    const tabs = await chrome.tabs.query({ url: statsUrl });
    if (tabs && tabs.length > 0 && tabs[0].id !== undefined) {
      await chrome.tabs.update(tabs[0].id, { active: true });
      if (tabs[0].windowId !== undefined) {
        await chrome.windows.update(tabs[0].windowId, { focused: true });
      }
      return { ok: true, reused: true };
    }
  } catch (_) {}

  await chrome.tabs.create({ url: statsUrl });
  return { ok: true, reused: false };
}

async function handleFetchSeasonFallback({ epId, ssId }) {
  const query = epId
    ? `ep_id=${encodeURIComponent(String(epId))}`
    : ssId
      ? `season_id=${encodeURIComponent(String(ssId))}`
      : '';
  if (!query) return { ok: false, error: 'missing epId/ssId' };

  try {
    const res = await fetch(`https://api.bilibili.com/pgc/view/web/season?${query}`, {
      credentials: 'include'
    });
    if (!res.ok) return { ok: false, status: res.status };
    const data = await res.json();
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

async function handleFetchHistoryPage({ max, view_at, business, ps }) {
  const params = new URLSearchParams();
  params.set('ps', String(Math.min(30, Math.max(10, Number(ps) || 30))));
  params.set('type', 'all');
  if (max) params.set('max', String(max));
  if (view_at) params.set('view_at', String(view_at));
  if (business) params.set('business', String(business));

  try {
    const res = await fetch(`https://api.bilibili.com/x/web-interface/history/cursor?${params.toString()}`, {
      credentials: 'include'
    });
    if (res.status === 412) {
      return { ok: false, rateLimited: true, status: 412, error: '触发 B站风控限流 (412)，已停止扫描' };
    }
    if (!res.ok) {
      return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    }
    const json = await res.json();
    if (json && (json.code === -412 || json.code === -509)) {
      return { ok: false, rateLimited: true, code: json.code, error: '触发 B站风控限流，已停止扫描' };
    }
    if (json && json.code === -101) {
      return { ok: false, notLoggedIn: true, code: -101, error: '未检测到 B站登录状态，请先登录 bilibili.com 后重试' };
    }
    if (!json || json.code !== 0 || !json.data) {
      return { ok: false, code: json?.code, error: json?.message || '历史接口返回异常' };
    }
    return { ok: true, data: json.data };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

const HANDLERS = {
  [MSG_TYPES.RECORD_WATCH_LOG]: (m) => handleRecordWatchLog(m.payload),
  [MSG_TYPES.GET_STATE]: () => handleGetState(),
  [MSG_TYPES.UPDATE_SETTINGS]: (m) => handleUpdateSettings(m.settings),
  [MSG_TYPES.DELETE_WATCH_LOG]: (m) => handleDeleteWatchLog(m.log_id),
  [MSG_TYPES.DELETE_SEASON_LOGS]: (m) => handleDeleteSeasonLogs(m.season_id),
  [MSG_TYPES.CLEAR_ALL_LOGS]: () => handleClearAllLogs(),
  [MSG_TYPES.IMPORT_DATA]: (m) => handleImportData(m),
  [MSG_TYPES.OPEN_STATS_PAGE]: () => handleOpenStatsPage(),
  [MSG_TYPES.FETCH_SEASON_FALLBACK]: (m) => handleFetchSeasonFallback(m),
  [MSG_TYPES.FETCH_HISTORY_PAGE]: (m) => handleFetchHistoryPage(m)
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;
  const handler = HANDLERS[message.type];
  if (!handler) {
    sendResponse({ ok: false, error: 'unknown message type' });
    return false;
  }

  Promise.resolve()
    .then(() => handler(message))
    .then((res) => sendResponse(res))
    .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));

  return true;
});
