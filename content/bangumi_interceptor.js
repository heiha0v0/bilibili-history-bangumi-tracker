/**
 * MAIN World (document_start) Interceptor for Bilibili Bangumi & Movie/PGC Play Pages (/bangumi/play/*).
 *
 * Responsibilities:
 * 1. Intercept fetch & XHR for /pgc/view/(web|pc)/season and cache complete episode & section tables.
 * 2. Extract SSR hydrated globals (window.__INITIAL_STATE__ / window.__NEXT_DATA__) on demand.
 * 3. Bridge window.player playback state for HEVC/AV1 software-decoded <bwp-video> mode.
 * 4. Emit history.pushState / replaceState URL notifications as SPA backup for Navigation API.
 */
(function () {
  'use strict';

  if (window.__BILI_BANGUMI_EXT_MAIN_INSTALLED__) return;
  window.__BILI_BANGUMI_EXT_MAIN_INSTALLED__ = true;

  const EVT = Object.freeze({
    SEASON: 'BILI_EXT_BANGUMI_SEASON_DATA',
    READY: 'BILI_EXT_BANGUMI_READY',
    ALIVE: 'BILI_EXT_BANGUMI_ALIVE',
    REQ_SSR: 'BILI_EXT_BANGUMI_REQUEST_SSR',
    URL_CHANGE: 'BILI_EXT_BANGUMI_URL_CHANGE',
    QUERY_PLAYER: 'BILI_EXT_BANGUMI_QUERY_PLAYER',
    PLAYER_STATE: 'BILI_EXT_BANGUMI_PLAYER_STATE'
  });

  const NON_MAIN_BADGE_RE = /^(预告|PV|花絮|先导|彩蛋|特报|宣传|OP|ED|片头|片尾|幕后|访谈)$/i;
  const NON_MAIN_TITLE_RE = /^(PV|CM|预告|花絮|先导|特报|宣传片|定档预告|终极预告|OP|ED|片头曲|片尾曲|幕后花絮)(\s|\d|：|:|-|$)/i;
  const MAIN_SECTION_RE = /^(正片|全集|本篇)$/;

  const MAX_BUFFER = 40;
  const buffer = [];
  let seqCounter = 0;

  function emit(name, detail) {
    try {
      window.dispatchEvent(new CustomEvent(name, { detail }));
    } catch (_) {}
  }

  function resolveUrl(input) {
    if (!input) return '';
    try {
      if (typeof input === 'string') return new URL(input, window.location.href).href;
      if (input instanceof Request) return input.url;
      if (typeof input.url === 'string') return new URL(input.url, window.location.href).href;
    } catch (_) {
      return String(input || '');
    }
    return '';
  }

  function isSeasonApi(url) {
    return Boolean(url) && /\/pgc\/view\/(?:web|pc)\/season(?:\?|$)/i.test(url);
  }

  function normalizeDuration(raw) {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n > 20000 ? Math.round(n / 1000) : Math.round(n);
  }

  function formatEpTitle(ep, seasonType) {
    const show = String(ep.show_title || '').trim();
    if (show) return show;
    const title = String(ep.title || ep.titleFormat || '').trim();
    const longTitle = String(ep.long_title || ep.longTitle || '').trim();
    if (seasonType === 2) return longTitle || title || '正片';
    if (title && longTitle) {
      return /^\d+(\.\d+)?$/.test(title) ? `第${title}话 ${longTitle}` : `${title} ${longTitle}`;
    }
    if (title) return /^\d+(\.\d+)?$/.test(title) ? `第${title}话` : title;
    return longTitle || `ep${ep.id || ep.ep_id || ''}`;
  }

  function normalizeEpisode(ep, season, fromMainList) {
    if (!ep || typeof ep !== 'object') return null;
    const epId = String(ep.id || ep.ep_id || '').trim();
    if (!epId) return null;

    const badge = String(ep.badge || '').trim();
    const title = String(ep.title || '').trim();
    const longTitle = String(ep.long_title || ep.longTitle || '').trim();
    const sectionType = ep.section_type !== undefined ? Number(ep.section_type) : 0;

    let isMain = Boolean(fromMainList);
    if (isMain) {
      if (sectionType !== 0 && !Number.isNaN(sectionType)) isMain = false;
      else if (badge && NON_MAIN_BADGE_RE.test(badge)) isMain = false;
      else if (NON_MAIN_TITLE_RE.test(title) || NON_MAIN_TITLE_RE.test(longTitle)) isMain = false;
    }

    return {
      ep_id: epId,
      season_id: season.season_id,
      season_type: season.season_type,
      season_title: season.season_title,
      ep_title: formatEpTitle(ep, season.season_type),
      cover: String(ep.cover || season.cover || '').trim(),
      season_cover: season.cover,
      bvid: String(ep.bvid || '').trim(),
      cid: ep.cid ? String(ep.cid) : '',
      badge,
      duration: normalizeDuration(ep.duration),
      is_main: isMain
    };
  }

  function normalizeSeasonResult(result, source, activeEpId) {
    if (!result || typeof result !== 'object') return null;
    const season = {
      season_id: String(result.season_id || result.seasonId || '').trim(),
      season_title: String(result.season_title || result.title || result.media_title || '').trim(),
      cover: String(result.cover || result.square_cover || result.vertical_cover || '').trim(),
      season_type: Number(result.type || result.season_type || 1)
    };

    const episodes = [];
    const seen = new Set();

    const mainList = Array.isArray(result.episodes)
      ? result.episodes
      : Array.isArray(result.epList)
        ? result.epList
        : [];
    for (let i = 0; i < mainList.length; i++) {
      const ep = normalizeEpisode(mainList[i], season, true);
      if (ep && !seen.has(ep.ep_id)) {
        seen.add(ep.ep_id);
        episodes.push(ep);
      }
    }

    const sections = Array.isArray(result.section)
      ? result.section
      : Array.isArray(result.sections)
        ? result.sections
        : [];
    for (let s = 0; s < sections.length; s++) {
      const sec = sections[s];
      if (!sec || typeof sec !== 'object') continue;
      const secMain = Number(sec.type) === 0 || MAIN_SECTION_RE.test(String(sec.title || '').trim());
      const secEps = Array.isArray(sec.episodes) ? sec.episodes : Array.isArray(sec.epList) ? sec.epList : [];
      for (let j = 0; j < secEps.length; j++) {
        const ep = normalizeEpisode(secEps[j], season, secMain);
        if (ep && !seen.has(ep.ep_id)) {
          seen.add(ep.ep_id);
          episodes.push(ep);
        }
      }
    }

    if (!season.season_id && episodes.length === 0) return null;

    return {
      seq: ++seqCounter,
      source,
      season_id: season.season_id,
      season_title: season.season_title,
      cover: season.cover,
      season_type: season.season_type,
      active_ep_id: activeEpId ? String(activeEpId) : '',
      episodes,
      replayed: false,
      ts: Date.now()
    };
  }

  function pushAndEmit(payload) {
    if (!payload) return;
    if (buffer.length >= MAX_BUFFER) buffer.shift();
    buffer.push(payload);
    emit(EVT.SEASON, payload);
  }

  function extractSsrGlobals() {
    // 1. Vue SSR: window.__INITIAL_STATE__
    try {
      const st = window.__INITIAL_STATE__;
      if (st && typeof st === 'object') {
        const info = st.mediaInfo || st.seasonInfo || {};
        const epInfo = st.epInfo || {};
        const payload = normalizeSeasonResult(
          {
            season_id: info.season_id || info.id || st.season_id || '',
            season_title: info.season_title || info.title || '',
            cover: info.cover || info.square_cover || '',
            type: info.type || info.season_type || 1,
            episodes: Array.isArray(st.epList) ? st.epList : Array.isArray(info.episodes) ? info.episodes : [],
            sections: Array.isArray(st.sections) ? st.sections : Array.isArray(info.section) ? info.section : []
          },
          'ssr_initial_state',
          epInfo.id || epInfo.ep_id || ''
        );
        if (payload) {
          pushAndEmit(payload);
          return true;
        }
      }
    } catch (_) {}

    // 2. Next.js SSR: window.__NEXT_DATA__
    try {
      const queries = window.__NEXT_DATA__?.props?.pageProps?.dehydratedState?.queries;
      if (Array.isArray(queries)) {
        let activeEp = '';
        let seasonObj = null;
        for (let i = 0; i < queries.length; i++) {
          const d = queries[i]?.state?.data;
          if (!d || typeof d !== 'object') continue;
          const cand = d.seasonInfo || d.result || d;
          if (cand && (cand.season_id || Array.isArray(cand.episodes) || Array.isArray(cand.epList))) {
            seasonObj = cand;
          }
          const ep = d.initEpInfo || d.epInfo;
          if (ep && (ep.id || ep.ep_id)) activeEp = String(ep.id || ep.ep_id);
        }
        if (seasonObj) {
          const payload = normalizeSeasonResult(seasonObj, 'ssr_next_data', activeEp);
          if (payload) {
            pushAndEmit(payload);
            return true;
          }
        }
      }
    } catch (_) {}

    return false;
  }

  // Handshake, SSR refresh & window.player bridge
  window.addEventListener(EVT.READY, function () {
    for (let i = 0; i < buffer.length; i++) {
      emit(EVT.SEASON, Object.assign({}, buffer[i], { replayed: true }));
    }
    extractSsrGlobals();
  });

  window.addEventListener(EVT.REQ_SSR, extractSsrGlobals);

  window.addEventListener(EVT.QUERY_PLAYER, function () {
    try {
      const p = window.player;
      if (!p || typeof p !== 'object') return;
      const currentTime = typeof p.getCurrentTime === 'function' ? Number(p.getCurrentTime()) : NaN;
      const duration = typeof p.getDuration === 'function' ? Number(p.getDuration()) : NaN;
      const playbackRate = typeof p.getPlaybackRate === 'function' ? Number(p.getPlaybackRate()) : NaN;
      const paused = typeof p.isPaused === 'function' ? Boolean(p.isPaused()) : undefined;
      if (Number.isFinite(currentTime) || Number.isFinite(duration)) {
        emit(EVT.PLAYER_STATE, {
          currentTime: Number.isFinite(currentTime) ? currentTime : null,
          duration: Number.isFinite(duration) ? duration : null,
          playbackRate: Number.isFinite(playbackRate) ? playbackRate : null,
          paused,
          ts: Date.now()
        });
      }
    } catch (_) {}
  });

  // Hook window.fetch
  const rawFetch = window.fetch;
  if (typeof rawFetch === 'function') {
    window.fetch = function (...args) {
      const matched = isSeasonApi(resolveUrl(args[0]));
      const promise = rawFetch.apply(this, args);
      if (!matched) return promise;

      promise
        .then((res) => {
          if (!res || !res.ok) return;
          res
            .clone()
            .json()
            .then((json) => {
              if (json && json.code === 0) {
                pushAndEmit(normalizeSeasonResult(json.result || json.data, 'fetch_season', ''));
              }
            })
            .catch(() => {});
        })
        .catch(() => {});
      return promise;
    };
  }

  // Hook XMLHttpRequest
  const rawOpen = XMLHttpRequest.prototype.open;
  const rawSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__biliSeasonMatch = isSeasonApi(resolveUrl(url));
    return rawOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    if (this.__biliSeasonMatch) {
      this.addEventListener('load', function () {
        try {
          const json =
            this.responseType === 'json' && this.response
              ? this.response
              : typeof this.responseText === 'string' && this.responseText
                ? JSON.parse(this.responseText)
                : null;
          if (json && json.code === 0) {
            pushAndEmit(normalizeSeasonResult(json.result || json.data, 'xhr_season', ''));
          }
        } catch (_) {}
      });
    }
    return rawSend.apply(this, args);
  };

  // Hook history.pushState / replaceState as SPA backup
  ['pushState', 'replaceState'].forEach((method) => {
    const orig = history[method];
    if (typeof orig !== 'function') return;
    history[method] = function (...args) {
      const out = orig.apply(this, args);
      emit(EVT.URL_CHANGE, { href: window.location.href, method });
      setTimeout(extractSsrGlobals, 120);
      return out;
    };
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', extractSsrGlobals);
  } else {
    extractSsrGlobals();
  }

  emit(EVT.ALIVE, { ts: Date.now() });
})();
