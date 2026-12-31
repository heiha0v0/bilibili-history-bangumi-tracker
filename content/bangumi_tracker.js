/**
 * ISOLATED World Content Script for Bilibili Bangumi & Movie/PGC Play Pages (/bangumi/play/*) — Clean V2.
 *
 * Modular Architecture:
 * 1. Settings & Multi-Sitting Progress Cache (14-day TTL so splitting a movie across sittings still counts)
 * 2. Triple-Insurance Metadata Resolver (MAIN intercept + SSR globals + active credentialed fetch + SW fallback)
 * 3. Completion Engine (anti-cheat playbackRate delta + regular series vs movie/long-feature end-credits tolerance)
 * 4. Dual-Player Engine (native <video> + HEVC/AV1 <bwp-video> via window.player / props / control bar / ARIA)
 * 5. SPA Navigation Engine (Navigation API + popstate + pushState hook + watchdog, redirect-safe on /ss -> /ep)
 */
(function () {
  'use strict';

  if (window.__BILI_BANGUMI_EXT_ISOLATED_INSTALLED__) return;
  window.__BILI_BANGUMI_EXT_ISOLATED_INSTALLED__ = true;

  const EVT = Object.freeze({
    SEASON: 'BILI_EXT_BANGUMI_SEASON_DATA',
    READY: 'BILI_EXT_BANGUMI_READY',
    ALIVE: 'BILI_EXT_BANGUMI_ALIVE',
    REQ_SSR: 'BILI_EXT_BANGUMI_REQUEST_SSR',
    URL_CHANGE: 'BILI_EXT_BANGUMI_URL_CHANGE',
    QUERY_PLAYER: 'BILI_EXT_BANGUMI_QUERY_PLAYER',
    PLAYER_STATE: 'BILI_EXT_BANGUMI_PLAYER_STATE'
  });

  const DEFAULT_SETTINGS = Object.freeze({
    min_watch_ratio: 0.8,
    min_progress_ratio: 0.9,
    max_remaining_seconds: 120,
    movie_min_watch_ratio: 0.78,
    movie_min_progress_ratio: 0.85,
    movie_max_remaining_seconds: 600,
    ignore_non_main_episodes: true
  });

  const SEASON_LABELS = Object.freeze({
    1: '番剧',
    2: '电影',
    3: '纪录片',
    4: '国创',
    5: '电视剧',
    7: '综艺'
  });

  const SHORT_CLIP_GUARD_SEC = 180;
  const LONG_FEATURE_SEC = 3600;
  const BWP_POLL_MS = 1000;
  const WATCHDOG_MS = 1500;
  const FETCH_RETRY_COOLDOWN_MS = 15000;

  const PROGRESS_CACHE_KEY = 'watch_progress_cache';
  const PROGRESS_CACHE_MAX = 200;
  const PROGRESS_CACHE_TTL_MS = 14 * 24 * 3600 * 1000;
  const PROGRESS_SAVE_THROTTLE_MS = 15000;

  const NON_MAIN_BADGE_RE = /^(预告|PV|花絮|先导|彩蛋|特报|宣传|OP|ED|片头|片尾|幕后|访谈)$/i;
  const NON_MAIN_TITLE_RE = /^(PV|CM|预告|花絮|先导|特报|宣传片|定档预告|终极预告|OP|ED|片头曲|片尾曲|幕后花絮)(\s|\d|：|:|-|$)/i;
  const MAIN_SECTION_RE = /^(正片|全集|本篇)$/;

  // ===========================================================================
  // 1. Settings & Multi-Sitting Progress Cache
  // ===========================================================================

  let settings = Object.assign({}, DEFAULT_SETTINGS);
  let lastProgressSaveTs = 0;

  function clamp(v, min, max, fb) {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fb;
  }

  function sanitizeSettings(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    return {
      min_watch_ratio: clamp(s.min_watch_ratio, 0.1, 1.0, DEFAULT_SETTINGS.min_watch_ratio),
      min_progress_ratio: clamp(s.min_progress_ratio, 0.5, 1.0, DEFAULT_SETTINGS.min_progress_ratio),
      max_remaining_seconds: Math.round(clamp(s.max_remaining_seconds, 0, 600, DEFAULT_SETTINGS.max_remaining_seconds)),
      movie_min_watch_ratio: clamp(s.movie_min_watch_ratio, 0.1, 1.0, DEFAULT_SETTINGS.movie_min_watch_ratio),
      movie_min_progress_ratio: clamp(s.movie_min_progress_ratio, 0.5, 1.0, DEFAULT_SETTINGS.movie_min_progress_ratio),
      movie_max_remaining_seconds: Math.round(
        clamp(s.movie_max_remaining_seconds, 0, 1800, DEFAULT_SETTINGS.movie_max_remaining_seconds)
      ),
      ignore_non_main_episodes:
        typeof s.ignore_non_main_episodes === 'boolean' ? s.ignore_non_main_episodes : DEFAULT_SETTINGS.ignore_non_main_episodes
    };
  }

  function loadSettings() {
    try {
      chrome.storage.local.get(['settings'], (res) => {
        if (!chrome.runtime.lastError && res && res.settings) {
          settings = sanitizeSettings(res.settings);
        }
      });
    } catch (_) {}
  }

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.settings) {
        settings = sanitizeSettings(changes.settings.newValue);
      }
    });
  } catch (_) {}

  function createSession(epId, ssId) {
    return {
      epId: epId || '',
      ssId: ssId || '',
      recorded: false,
      checkInPending: false,
      effectiveSeconds: 0,
      hydrated: false,
      lastTime: null,
      duration: 0,
      maxReachedTime: 0,
      endedTriggered: false,
      playerMode: 'none'
    };
  }

  let session = createSession('', '');

  function hydrateProgress(epId) {
    if (!epId || session.hydrated || session.recorded) return;
    session.hydrated = true;
    const ref = session;
    try {
      chrome.storage.local.get([PROGRESS_CACHE_KEY], (res) => {
        if (chrome.runtime.lastError || session !== ref || ref.recorded) return;
        const cache = res?.[PROGRESS_CACHE_KEY];
        const saved = cache && typeof cache === 'object' ? cache[String(epId)] : null;
        if (saved && Number.isFinite(saved.seconds) && saved.seconds > 0 && Date.now() - Number(saved.updatedAt || 0) < PROGRESS_CACHE_TTL_MS) {
          ref.effectiveSeconds += saved.seconds;
        }
      });
    } catch (_) {}
  }

  function persistProgress(force) {
    const epId = session.epId || resolveCurrentEpId();
    if (!epId || session.recorded || session.effectiveSeconds < 10) return;
    const now = Date.now();
    if (!force && now - lastProgressSaveTs < PROGRESS_SAVE_THROTTLE_MS) return;
    lastProgressSaveTs = now;

    const secs = Math.round(session.effectiveSeconds);
    try {
      chrome.storage.local.get([PROGRESS_CACHE_KEY], (res) => {
        if (chrome.runtime.lastError) return;
        const cache = res?.[PROGRESS_CACHE_KEY] && typeof res[PROGRESS_CACHE_KEY] === 'object'
          ? Object.assign({}, res[PROGRESS_CACHE_KEY])
          : {};
        cache[String(epId)] = { seconds: secs, updatedAt: now };

        const entries = Object.entries(cache).filter(([, v]) => v && now - Number(v.updatedAt || 0) < PROGRESS_CACHE_TTL_MS);
        if (entries.length > PROGRESS_CACHE_MAX) {
          entries.sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0));
          entries.length = PROGRESS_CACHE_MAX;
        }
        chrome.storage.local.set({ [PROGRESS_CACHE_KEY]: Object.fromEntries(entries) });
      });
    } catch (_) {}
  }

  function clearProgress(epId) {
    if (!epId) return;
    try {
      chrome.storage.local.get([PROGRESS_CACHE_KEY], (res) => {
        if (chrome.runtime.lastError) return;
        const cache = res?.[PROGRESS_CACHE_KEY];
        if (!cache || typeof cache !== 'object' || !(String(epId) in cache)) return;
        const next = Object.assign({}, cache);
        delete next[String(epId)];
        chrome.storage.local.set({ [PROGRESS_CACHE_KEY]: next });
      });
    } catch (_) {}
  }

  // ===========================================================================
  // 2. Triple-Insurance Metadata Resolver
  // ===========================================================================

  const seenSeq = new Set();
  const episodeById = new Map();
  const seasonById = new Map();
  const inFlightFetches = new Map();
  const failedFetchTs = new Map();
  let ssrActiveEpId = '';

  function getMediaTypeLabel(seasonType) {
    return SEASON_LABELS[Number(seasonType)] || '番剧';
  }

  function parseUrl(href) {
    const str = String(href || window.location.href);
    const ep = str.match(/\/bangumi\/play\/ep(\d+)/i);
    const ss = str.match(/\/bangumi\/play\/ss(\d+)/i);
    return { epId: ep ? ep[1] : '', ssId: ss ? ss[1] : '' };
  }

  function ingestSeason(payload) {
    if (!payload || typeof payload !== 'object') return;
    if (payload.seq && seenSeq.has(payload.seq)) return;
    if (payload.seq) seenSeq.add(payload.seq);

    if (payload.active_ep_id) ssrActiveEpId = String(payload.active_ep_id);

    const eps = Array.isArray(payload.episodes) ? payload.episodes : [];
    for (let i = 0; i < eps.length; i++) {
      if (eps[i] && eps[i].ep_id) episodeById.set(String(eps[i].ep_id), eps[i]);
    }

    if (payload.season_id) {
      seasonById.set(String(payload.season_id), {
        season_id: String(payload.season_id),
        season_title: String(payload.season_title || ''),
        cover: String(payload.cover || ''),
        season_type: Number(payload.season_type || 1),
        episodes: eps
      });
    }

    if (!session.epId) {
      const resolved = resolveCurrentEpId();
      if (resolved) {
        session.epId = resolved;
        hydrateProgress(resolved);
      }
    }
  }

  function parseRawSeasonApi(result) {
    if (!result || typeof result !== 'object') return null;
    const seasonId = String(result.season_id || '').trim();
    const seasonTitle = String(result.season_title || result.title || '').trim();
    const cover = String(result.cover || result.square_cover || '').trim();
    const seasonType = Number(result.type || 1);

    const formatTitle = (ep) => {
      const show = String(ep.show_title || '').trim();
      if (show) return show;
      const t = String(ep.title || '').trim();
      const lt = String(ep.long_title || '').trim();
      if (seasonType === 2) return lt || t || '正片';
      if (t && lt) return /^\d+(\.\d+)?$/.test(t) ? `第${t}话 ${lt}` : `${t} ${lt}`;
      if (t) return /^\d+(\.\d+)?$/.test(t) ? `第${t}话` : t;
      return lt || `ep${ep.id || ep.ep_id || ''}`;
    };

    const normDur = (d) => {
      const n = Number(d);
      if (!Number.isFinite(n) || n <= 0) return 0;
      return n > 20000 ? Math.round(n / 1000) : Math.round(n);
    };

    const episodes = [];
    const seen = new Set();

    const addEp = (ep, fromMain) => {
      if (!ep || typeof ep !== 'object') return;
      const epId = String(ep.id || ep.ep_id || '').trim();
      if (!epId || seen.has(epId)) return;
      seen.add(epId);

      const badge = String(ep.badge || '').trim();
      const title = String(ep.title || '').trim();
      const lt = String(ep.long_title || '').trim();
      const secType = ep.section_type !== undefined ? Number(ep.section_type) : 0;

      let isMain = Boolean(fromMain);
      if (isMain) {
        if (secType !== 0 && !Number.isNaN(secType)) isMain = false;
        else if (badge && NON_MAIN_BADGE_RE.test(badge)) isMain = false;
        else if (NON_MAIN_TITLE_RE.test(title) || NON_MAIN_TITLE_RE.test(lt)) isMain = false;
      }

      episodes.push({
        ep_id: epId,
        season_id: seasonId,
        season_type: seasonType,
        season_title: seasonTitle,
        ep_title: formatTitle(ep),
        cover: String(ep.cover || cover || '').trim(),
        season_cover: cover,
        bvid: String(ep.bvid || '').trim(),
        cid: ep.cid ? String(ep.cid) : '',
        badge,
        duration: normDur(ep.duration),
        is_main: isMain
      });
    };

    if (Array.isArray(result.episodes)) result.episodes.forEach((ep) => addEp(ep, true));
    if (Array.isArray(result.section)) {
      result.section.forEach((sec) => {
        if (!sec || typeof sec !== 'object') return;
        const secMain = Number(sec.type) === 0 || MAIN_SECTION_RE.test(String(sec.title || '').trim());
        if (Array.isArray(sec.episodes)) sec.episodes.forEach((ep) => addEp(ep, secMain));
      });
    }

    return { season_id: seasonId, season_title: seasonTitle, cover, season_type: seasonType, episodes };
  }

  function detectActiveEpFromDom() {
    const selectors = [
      '[class*="epList"] [class*="active"] a[href*="/bangumi/play/ep"]',
      '[class*="epList"] a[class*="active"][href*="/bangumi/play/ep"]',
      '[class*="eplist"] [class*="cursor"] a[href*="/bangumi/play/ep"]',
      '[class*="ep_list"] [class*="active"] a[href*="/bangumi/play/ep"]',
      '.ep-item.cursor a[href*="/bangumi/play/ep"]',
      'a.ep-item.cursor[href*="/bangumi/play/ep"]'
    ];
    for (let i = 0; i < selectors.length; i++) {
      const el = document.querySelector(selectors[i]);
      if (el) {
        const m = (el.getAttribute('href') || '').match(/\/bangumi\/play\/ep(\d+)/i);
        if (m) return m[1];
      }
    }
    return '';
  }

  function resolveCurrentEpId() {
    const { epId, ssId } = parseUrl(window.location.href);
    if (epId) return epId;
    if (ssrActiveEpId) {
      const meta = episodeById.get(ssrActiveEpId);
      if (!ssId || !meta || !meta.season_id || meta.season_id === ssId) return ssrActiveEpId;
    }
    const domEp = detectActiveEpFromDom();
    if (domEp) return domEp;
    if (ssId && seasonById.has(ssId)) {
      const s = seasonById.get(ssId);
      if (s.episodes.length === 1) return s.episodes[0].ep_id;
      const firstMain = s.episodes.find((e) => e.is_main);
      if (firstMain) return firstMain.ep_id;
    }
    return '';
  }

  function getCachedEpisode() {
    const epId = resolveCurrentEpId();
    return epId && episodeById.has(epId) ? episodeById.get(epId) : null;
  }

  async function fetchSeasonFallback(epId, ssId) {
    const key = epId ? `ep:${epId}` : ssId ? `ss:${ssId}` : '';
    if (!key) return null;
    if (inFlightFetches.has(key)) return inFlightFetches.get(key);
    if (Date.now() - (failedFetchTs.get(key) || 0) < FETCH_RETRY_COOLDOWN_MS) return null;

    const promise = (async () => {
      const query = epId ? `ep_id=${encodeURIComponent(epId)}` : `season_id=${encodeURIComponent(ssId)}`;
      let json = null;

      try {
        const res = await fetch(`https://api.bilibili.com/pgc/view/web/season?${query}`, { credentials: 'include' });
        if (res.ok) json = await res.json();
      } catch (_) {}

      if (!json || json.code !== 0) {
        try {
          const bg = await new Promise((resolve) => {
            chrome.runtime.sendMessage({ type: 'FETCH_SEASON_FALLBACK', epId, ssId }, (resp) => {
              resolve(chrome.runtime.lastError ? null : resp);
            });
          });
          if (bg && bg.ok && bg.data) json = bg.data;
        } catch (_) {}
      }

      if (json && json.code === 0 && (json.result || json.data)) {
        const parsed = parseRawSeasonApi(json.result || json.data);
        if (parsed) {
          ingestSeason(parsed);
          return parsed;
        }
      }

      failedFetchTs.set(key, Date.now());
      return null;
    })();

    inFlightFetches.set(key, promise);
    try {
      return await promise;
    } finally {
      inFlightFetches.delete(key);
    }
  }

  async function ensureMetadata() {
    let ep = getCachedEpisode();
    if (ep) return ep;

    window.dispatchEvent(new CustomEvent(EVT.REQ_SSR));
    await new Promise((r) => setTimeout(r, 80));
    ep = getCachedEpisode();
    if (ep) return ep;

    const { epId, ssId } = parseUrl(window.location.href);
    const targetEp = epId || resolveCurrentEpId();
    if (targetEp || ssId) {
      await fetchSeasonFallback(targetEp, ssId);
      ep = getCachedEpisode();
    }
    return ep;
  }

  function inferTypeFromDocTitle(title) {
    const t = String(title || '');
    if (/_?电影_?/.test(t)) return 2;
    if (/_?纪录片_?/.test(t)) return 3;
    if (/_?国创_?/.test(t)) return 4;
    if (/_?电视剧_?/.test(t)) return 5;
    if (/_?综艺_?/.test(t)) return 7;
    return 1;
  }

  function buildDomFallbackMeta() {
    const { epId, ssId } = parseUrl(window.location.href);
    const resolvedEp = epId || resolveCurrentEpId() || (ssId ? `ss${ssId}` : String(Date.now()));
    const seasonType = inferTypeFromDocTitle(document.title);
    const rawTitle = (document.title || '').replace(/_?(番剧|电影|纪录片|综艺|电视剧|国创)?_?bilibili_?哔哩哔哩.*$/i, '').trim();
    const titleEl = document.querySelector('a[class*="mediainfo_mediaTitle"], h1[class*="media-title"], .media-info-title-t, [class*="mediaTitle"]');
    const seasonTitle = (titleEl?.textContent || '').trim() || rawTitle || '未知影视/番剧';
    const coverEl = document.querySelector('[class*="mediainfo_mediaCover"] img, .media-cover img, meta[property="og:image"]');
    const cover = coverEl?.getAttribute('content') || coverEl?.getAttribute('src') || '';

    return {
      ep_id: resolvedEp,
      season_id: ssId || `unknown_${resolvedEp}`,
      season_type: seasonType,
      season_title: seasonTitle,
      ep_title: rawTitle && rawTitle !== seasonTitle ? rawTitle : seasonType === 2 ? '正片' : `ep${resolvedEp}`,
      cover,
      duration: session.duration || 0,
      is_main: true
    };
  }

  // ===========================================================================
  // 3. Completion Engine & Subtle Check-In Toast
  // ===========================================================================

  function onProgressSample({ currentTime, duration, playbackRate, paused, ended, isBwp }) {
    if (Number.isFinite(duration) && duration > 0) session.duration = duration;
    if (ended) session.endedTriggered = true;

    if (!Number.isFinite(currentTime) || currentTime < 0) {
      if (ended) evaluateCompletion(session.duration || session.maxReachedTime);
      return;
    }

    if (currentTime > session.maxReachedTime) session.maxReachedTime = currentTime;

    if (paused && !ended) {
      session.lastTime = currentTime;
      return;
    }

    if (session.lastTime !== null) {
      const dt = currentTime - session.lastTime;
      const maxDelta = isBwp
        ? Number.isFinite(playbackRate) && playbackRate > 0
          ? 2 * Math.max(playbackRate, 1) + 0.5
          : 5.0
        : 2 * Math.max(clamp(playbackRate, 0.25, 4, 1), 1);

      if (dt > 0 && dt <= maxDelta) {
        session.effectiveSeconds += dt;
        persistProgress(false);
      }
    }

    session.lastTime = currentTime;
    evaluateCompletion(currentTime);
  }

  function evaluateCompletion(currentTime) {
    if (session.recorded || session.checkInPending) return;

    const epMeta = getCachedEpisode();
    if (settings.ignore_non_main_episodes && epMeta && epMeta.is_main === false) return;

    const totalDur = session.duration > 0 ? session.duration : epMeta?.duration || 0;
    if (!Number.isFinite(totalDur) || totalDur <= 0) return;

    const pos = Number.isFinite(currentTime) ? currentTime : session.maxReachedTime;
    const watchRatio = session.effectiveSeconds / totalDur;
    const progressRatio = pos / totalDur;
    const remaining = Math.max(0, totalDur - pos);

    const seasonType = Number(epMeta?.season_type || seasonById.get(String(epMeta?.season_id || ''))?.season_type || 0);
    const isMovieOrLong = seasonType === 2 || totalDur >= LONG_FEATURE_SEC;

    const reqWatch = isMovieOrLong ? settings.movie_min_watch_ratio : settings.min_watch_ratio;
    const reqProg = isMovieOrLong ? settings.movie_min_progress_ratio : settings.min_progress_ratio;
    const maxRemain = isMovieOrLong
      ? Math.max(settings.movie_max_remaining_seconds, Math.round(totalDur * 0.12))
      : settings.max_remaining_seconds;

    const allowRemain = totalDur >= SHORT_CLIP_GUARD_SEC;
    const meetsWatch = watchRatio >= reqWatch;
    const meetsProg = progressRatio >= reqProg || (allowRemain && remaining <= maxRemain) || session.endedTriggered;

    if (meetsWatch && meetsProg) commitCheckIn(epMeta);
  }

  async function commitCheckIn(initialMeta) {
    if (session.recorded || session.checkInPending) return;
    session.checkInPending = true;
    const ref = session;

    try {
      let meta = initialMeta || (await ensureMetadata());
      if (session !== ref) return;

      if (settings.ignore_non_main_episodes && meta && meta.is_main === false) {
        ref.recorded = true;
        ref.checkInPending = false;
        return;
      }

      if (!meta) meta = buildDomFallbackMeta();

      ref.recorded = true;
      ref.checkInPending = false;

      const seasonType = Number(meta.season_type || seasonById.get(String(meta.season_id || ''))?.season_type || 1);
      const payload = {
        season_id: String(meta.season_id || ''),
        ep_id: String(meta.ep_id || ''),
        season_type: seasonType,
        media_type: getMediaTypeLabel(seasonType),
        season_title: String(meta.season_title || '未知影视/番剧'),
        ep_title: String(meta.ep_title || (seasonType === 2 ? '正片' : `ep${meta.ep_id || ''}`)),
        cover: String(meta.season_cover || meta.cover || ''),
        finished_at: Date.now()
      };

      chrome.runtime.sendMessage({ type: 'RECORD_WATCH_LOG', payload }, (res) => {
        if (chrome.runtime.lastError) return;
        if (res && res.ok) {
          clearProgress(payload.ep_id);
          showToast(payload, res.epWatchCount || 1);
        } else if (res && res.ok === false) {
          ref.recorded = false;
        }
      });
    } catch (_) {
      ref.checkInPending = false;
    }
  }

  function showToast(log, count) {
    const old = document.getElementById('bili-bangumi-ext-toast');
    if (old) old.remove();

    const toast = document.createElement('div');
    toast.id = 'bili-bangumi-ext-toast';
    Object.assign(toast.style, {
      position: 'fixed',
      right: '20px',
      bottom: '24px',
      zIndex: '2147483640',
      display: 'flex',
      alignItems: 'center',
      gap: '10px',
      maxWidth: '340px',
      padding: '9px 14px',
      borderRadius: '8px',
      background: 'rgba(24, 25, 28, 0.84)',
      color: '#ffffff',
      boxShadow: '0 6px 18px rgba(0, 0, 0, 0.18)',
      backdropFilter: 'blur(8px)',
      fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif',
      fontSize: '12px',
      lineHeight: '1.4',
      transition: 'opacity 0.22s ease, transform 0.22s ease',
      opacity: '0',
      transform: 'translateY(8px)'
    });

    const dot = document.createElement('span');
    dot.textContent = '✓';
    Object.assign(dot.style, {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: '20px',
      height: '20px',
      borderRadius: '50%',
      background: '#00aeec',
      color: '#ffffff',
      fontSize: '11px',
      fontWeight: '700',
      flexShrink: '0'
    });

    const info = document.createElement('div');
    info.style.flex = '1';
    info.style.minWidth = '0';

    const l1 = document.createElement('div');
    l1.style.fontWeight = '600';
    l1.textContent = `已完播打卡 · ${log.media_type}（第 ${count} 次）`;

    const l2 = document.createElement('div');
    l2.style.color = '#d0d3d9';
    l2.style.fontSize = '11px';
    l2.style.overflow = 'hidden';
    l2.style.textOverflow = 'ellipsis';
    l2.style.whiteSpace = 'nowrap';
    l2.textContent = `${log.season_title} · ${log.ep_title}`;

    info.appendChild(l1);
    info.appendChild(l2);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '统计 ›';
    Object.assign(btn.style, {
      padding: '3px 8px',
      borderRadius: '5px',
      border: '1px solid rgba(255,255,255,0.24)',
      background: 'transparent',
      color: '#ffffff',
      fontSize: '11px',
      cursor: 'pointer',
      flexShrink: '0'
    });
    btn.addEventListener('click', () => {
      try {
        chrome.runtime.sendMessage({ type: 'OPEN_STATS_PAGE' });
      } catch (_) {}
      toast.remove();
    });

    toast.appendChild(dot);
    toast.appendChild(info);
    toast.appendChild(btn);
    document.body.appendChild(toast);

    requestAnimationFrame(() => {
      toast.style.opacity = '1';
      toast.style.transform = 'translateY(0)';
    });

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      setTimeout(() => toast.remove(), 240);
    }, 4200);
  }

  // ===========================================================================
  // 4. Dual-Player Engine (<video> + HEVC/AV1 <bwp-video>)
  // ===========================================================================

  let boundVideo = null;
  let videoHandlers = null;
  let bwpTimer = null;
  let mainPlayerState = null;

  function parseClock(text) {
    if (!text || typeof text !== 'string') return NaN;
    const parts = text.trim().split(':').map((p) => Number(p.trim()));
    if (parts.length < 2 || parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) return NaN;
    return parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
  }

  function readBwpRate() {
    const active = document.querySelector(
      '.bpx-player-ctrl-playbackrate-menu-item.bpx-state-active[data-value], .bilibili-player-video-btn-speed-menu-list.bilibili-player-active[data-value]'
    );
    if (active) {
      const v = Number(active.getAttribute('data-value'));
      if (Number.isFinite(v) && v > 0) return v;
    }
    const label = document.querySelector('.bpx-player-ctrl-playbackrate-result, .bilibili-player-video-btn-speed-name');
    if (label) {
      const txt = (label.textContent || '').trim();
      if (txt === '倍速' || txt === '正常') return 1.0;
      const m = txt.match(/(\d+(?:\.\d+)?)\s*x/i);
      if (m) return Number(m[1]);
    }
    return NaN;
  }

  function readBwpState(bwpEl) {
    let currentTime = NaN;
    let duration = NaN;
    let playbackRate = NaN;
    let paused = false;
    let ended = false;

    // 0. MAIN world window.player bridge (works even in fullscreen when control bar auto-hides)
    if (mainPlayerState && Date.now() - mainPlayerState.ts < 1500) {
      if (typeof mainPlayerState.currentTime === 'number') currentTime = mainPlayerState.currentTime;
      if (typeof mainPlayerState.duration === 'number' && mainPlayerState.duration > 0) duration = mainPlayerState.duration;
      if (typeof mainPlayerState.playbackRate === 'number' && mainPlayerState.playbackRate > 0) playbackRate = mainPlayerState.playbackRate;
      if (typeof mainPlayerState.paused === 'boolean') paused = mainPlayerState.paused;
    }

    // 1. Direct <bwp-video> element properties
    if (bwpEl && (!Number.isFinite(currentTime) || !Number.isFinite(duration) || duration <= 0)) {
      if (!Number.isFinite(currentTime) && typeof bwpEl.currentTime === 'number') currentTime = bwpEl.currentTime;
      if ((!Number.isFinite(duration) || duration <= 0) && typeof bwpEl.duration === 'number' && bwpEl.duration > 0) duration = bwpEl.duration;
      if (typeof bwpEl.paused === 'boolean') paused = bwpEl.paused;
      if (typeof bwpEl.ended === 'boolean') ended = bwpEl.ended;
    }

    // 2. Control bar time text
    if (!Number.isFinite(currentTime) || !Number.isFinite(duration) || duration <= 0) {
      const curEl = document.querySelector('.bpx-player-ctrl-time-current, .bilibili-player-video-time-now');
      const durEl = document.querySelector('.bpx-player-ctrl-time-duration, .bilibili-player-video-time-total');
      if (curEl && durEl) {
        const c = parseClock(curEl.textContent);
        const d = parseClock(durEl.textContent);
        if (Number.isFinite(c)) currentTime = c;
        if (Number.isFinite(d) && d > 0) duration = d;
      } else {
        const lbl = document.querySelector('.bpx-player-ctrl-time-label');
        const parts = (lbl?.textContent || '').split('/');
        if (parts.length === 2) {
          const c = parseClock(parts[0]);
          const d = parseClock(parts[1]);
          if (Number.isFinite(c)) currentTime = c;
          if (Number.isFinite(d) && d > 0) duration = d;
        }
      }
    }

    // 3. Progress bar ARIA slider
    if (!Number.isFinite(currentTime) || !Number.isFinite(duration) || duration <= 0) {
      const slider = document.querySelector('.bpx-player-progress-schedule[aria-valuenow], .bpx-player-ctrl-progress [role="slider"][aria-valuenow]');
      if (slider) {
        const now = Number(slider.getAttribute('aria-valuenow'));
        const max = Number(slider.getAttribute('aria-valuemax'));
        if (Number.isFinite(now)) currentTime = now;
        if (Number.isFinite(max) && max > 0) duration = max;
      }
    }

    // 4. Container state classes
    const container = document.querySelector('.bpx-player-container, #bilibili-player');
    if (container) {
      if (container.classList.contains('bpx-state-paused')) paused = true;
      if (container.classList.contains('bpx-state-ending')) ended = true;
    }
    const endPanel = document.querySelector('.bpx-player-ending-panel');
    if (endPanel && window.getComputedStyle(endPanel).display !== 'none') ended = true;

    if (!Number.isFinite(playbackRate) || playbackRate <= 0) playbackRate = readBwpRate();
    return { currentTime, duration, playbackRate, paused, ended, isBwp: true };
  }

  function detachVideo() {
    if (boundVideo && videoHandlers) {
      Object.entries(videoHandlers).forEach(([evt, fn]) => boundVideo.removeEventListener(evt, fn));
    }
    boundVideo = null;
    videoHandlers = null;
  }

  function stopBwp() {
    if (bwpTimer) {
      clearInterval(bwpTimer);
      bwpTimer = null;
    }
  }

  function bindVideo(videoEl) {
    if (boundVideo === videoEl) return;
    detachVideo();
    stopBwp();
    boundVideo = videoEl;
    session.playerMode = 'video';

    const onUpdate = () => {
      if (!boundVideo) return;
      onProgressSample({
        currentTime: boundVideo.currentTime,
        duration: boundVideo.duration,
        playbackRate: boundVideo.playbackRate || 1,
        paused: boundVideo.paused,
        ended: boundVideo.ended,
        isBwp: false
      });
    };

    const onSeek = () => {
      if (boundVideo && Number.isFinite(boundVideo.currentTime)) session.lastTime = boundVideo.currentTime;
    };

    const onEnded = () => {
      if (!boundVideo) return;
      onProgressSample({
        currentTime: boundVideo.duration || boundVideo.currentTime,
        duration: boundVideo.duration,
        playbackRate: boundVideo.playbackRate || 1,
        paused: false,
        ended: true,
        isBwp: false
      });
    };

    const onDur = () => {
      if (boundVideo && Number.isFinite(boundVideo.duration) && boundVideo.duration > 0) {
        session.duration = boundVideo.duration;
      }
    };

    videoHandlers = {
      timeupdate: onUpdate,
      seeking: onSeek,
      seeked: onSeek,
      ended: onEnded,
      loadedmetadata: onDur,
      durationchange: onDur
    };
    Object.entries(videoHandlers).forEach(([evt, fn]) => boundVideo.addEventListener(evt, fn));
    onDur();
  }

  function bindBwp() {
    detachVideo();
    session.playerMode = 'bwp';
    if (bwpTimer) return;
    bwpTimer = setInterval(() => {
      window.dispatchEvent(new CustomEvent(EVT.QUERY_PLAYER));
      onProgressSample(readBwpState(document.querySelector('bwp-video')));
    }, BWP_POLL_MS);
  }

  function ensurePlayerBound() {
    const scope = document.querySelector('#bilibili-player, .bpx-player-container, .bpx-player-video-wrap') || document;
    const videoEl = scope.querySelector('video');
    const bwpEl = scope.querySelector('bwp-video');

    if (videoEl) {
      const valid = (Number.isFinite(videoEl.duration) && videoEl.duration > 0) || videoEl.readyState > 0 || !bwpEl;
      if (valid) {
        if (boundVideo !== videoEl || !boundVideo.isConnected) bindVideo(videoEl);
        return;
      }
    }

    if (bwpEl) {
      if (session.playerMode !== 'bwp' || !bwpTimer) bindBwp();
      return;
    }

    if (boundVideo && !boundVideo.isConnected) detachVideo();
  }

  // ===========================================================================
  // 5. SPA Navigation & Bootstrap
  // ===========================================================================

  let lastHref = window.location.href;

  function onUrlChange(nextHref) {
    const href = String(nextHref || window.location.href);
    lastHref = href;
    const { epId, ssId } = parseUrl(href);
    if (!epId && !ssId) return;

    if (epId && session.epId && epId === session.epId) return;

    // Initial /ssXXXX -> /epXXXX redirect of the exact same episode
    if (!session.epId && epId && session.ssId && !ssId && session.effectiveSeconds < 5) {
      const cached = episodeById.get(epId);
      if (!cached || !cached.season_id || cached.season_id === session.ssId) {
        session.epId = epId;
        hydrateProgress(epId);
        ensureMetadata();
        return;
      }
    }

    // Genuine episode switch: save unfinished progress, then reset
    persistProgress(true);
    session = createSession(epId, ssId);
    hydrateProgress(epId);
    detachVideo();
    stopBwp();

    window.dispatchEvent(new CustomEvent(EVT.REQ_SSR));
    ensureMetadata();
    ensurePlayerBound();
  }

  function setupNavigation() {
    if (window.navigation && typeof window.navigation.addEventListener === 'function') {
      window.navigation.addEventListener('navigate', (e) => {
        const dest = e?.destination?.url;
        if (dest && dest.includes('/bangumi/play/')) setTimeout(() => onUrlChange(dest), 60);
      });
      window.navigation.addEventListener('currententrychange', () => {
        if (window.location.href !== lastHref) onUrlChange(window.location.href);
      });
    }
    window.addEventListener('popstate', () => {
      if (window.location.href !== lastHref) onUrlChange(window.location.href);
    });
    window.addEventListener(EVT.URL_CHANGE, (e) => {
      const href = e?.detail?.href || window.location.href;
      if (href !== lastHref) onUrlChange(href);
    });
  }

  window.addEventListener(EVT.SEASON, (e) => e?.detail && ingestSeason(e.detail));
  window.addEventListener(EVT.PLAYER_STATE, (e) => {
    if (e?.detail && typeof e.detail === 'object') mainPlayerState = e.detail;
  });
  window.addEventListener(EVT.ALIVE, () => window.dispatchEvent(new CustomEvent(EVT.READY)));

  loadSettings();
  const initIds = parseUrl(window.location.href);
  session = createSession(initIds.epId, initIds.ssId);
  hydrateProgress(initIds.epId);

  window.addEventListener('pagehide', () => persistProgress(true));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persistProgress(true);
  });

  window.dispatchEvent(new CustomEvent(EVT.READY));
  setupNavigation();
  setTimeout(ensureMetadata, 600);

  function bootPlayerObserver() {
    if (!document.body) {
      setTimeout(bootPlayerObserver, 100);
      return;
    }
    ensurePlayerBound();
    const observer = new MutationObserver(() => {
      if (!boundVideo || !boundVideo.isConnected || session.playerMode === 'none') ensurePlayerBound();
    });
    observer.observe(document.querySelector('#bilibili-player, .bpx-player-container') || document.body, {
      childList: true,
      subtree: true
    });
    setInterval(() => {
      if (window.location.href !== lastHref) onUrlChange(window.location.href);
      ensurePlayerBound();
    }, WATCHDOG_MS);
  }

  bootPlayerObserver();
})();
