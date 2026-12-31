/**
 * MAIN World (document_start) Interceptor for Bilibili History Page (/history & /account/history).
 *
 * Captures /x/web-interface/history/(cursor|search|list) responses from fetch & XHR,
 * buffers early first-screen payloads in memory, replays them upon ISOLATED world handshake,
 * and signals request start & HTTP 412 / -412 / -509 rate limits.
 */
(function () {
  'use strict';

  if (window.__BILI_HIST_EXT_MAIN_INSTALLED__) return;
  window.__BILI_HIST_EXT_MAIN_INSTALLED__ = true;

  const EVT = Object.freeze({
    DATA: 'BILI_EXT_HISTORY_DATA',
    READY: 'BILI_EXT_HISTORY_READY',
    ALIVE: 'BILI_EXT_HISTORY_INTERCEPTOR_ALIVE',
    REQ_START: 'BILI_EXT_HISTORY_REQUEST_START',
    RATE_LIMIT: 'BILI_EXT_HISTORY_RATE_LIMITED'
  });

  const MAX_BUFFER = 300;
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

  function matchHistoryApi(url) {
    if (!url) return null;
    const isHistoryApi =
      url.includes('/x/web-interface/history/cursor') ||
      url.includes('/x/web-interface/history/search') ||
      url.includes('/x/web-interface/history/list');
    if (!isHistoryApi) return null;

    let keyword = '';
    let queryBusiness = '';
    try {
      const u = new URL(url, window.location.href);
      keyword = (u.searchParams.get('keyword') || '').trim();
      queryBusiness = (u.searchParams.get('business') || '').trim();
    } catch (_) {}

    return {
      url,
      // Only mark as search when an actual search keyword is supplied
      isSearch: keyword.length > 0,
      keyword,
      queryBusiness
    };
  }

  function normalizeItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const h = raw.history && typeof raw.history === 'object' ? raw.history : {};
    const business = String(h.business || '').trim();
    const oid = h.oid !== undefined && h.oid !== null ? String(h.oid) : '';
    const epid = h.epid !== undefined && h.epid !== null && Number(h.epid) > 0 ? String(h.epid) : '';

    return {
      bvid: String(h.bvid || '').trim(),
      avid: business === 'archive' && oid ? oid : '',
      epid,
      ssid: business === 'pgc' && oid ? oid : '',
      oid,
      kid: raw.kid !== undefined && raw.kid !== null ? String(raw.kid) : '',
      business,
      badge: String(raw.badge || '').trim(),
      tag_name: String(raw.tag_name || '').trim(),
      uri: String(raw.uri || '').trim(),
      title: String(raw.title || '').trim(),
      view_at: Number(raw.view_at || 0)
    };
  }

  function processResponse(meta, json, status) {
    if (status === 412 || (json && (json.code === -412 || json.code === -509))) {
      emit(EVT.RATE_LIMIT, {
        status: status || 200,
        code: json ? json.code : -412,
        url: meta.url,
        ts: Date.now()
      });
      return;
    }

    if (!json || json.code !== 0 || !json.data) return;

    const data = json.data;
    const rawList = Array.isArray(data.list) ? data.list : [];
    const items = [];
    for (let i = 0; i < rawList.length; i++) {
      const norm = normalizeItem(rawList[i]);
      if (norm) items.push(norm);
    }

    const cursor =
      data.cursor && typeof data.cursor === 'object'
        ? {
            max: Number(data.cursor.max || 0),
            view_at: Number(data.cursor.view_at || 0),
            business: String(data.cursor.business || ''),
            ps: Number(data.cursor.ps || 0)
          }
        : null;

    let hasMore = false;
    if (typeof data.has_more === 'boolean') {
      hasMore = data.has_more;
    } else if (cursor) {
      hasMore = items.length > 0 && !(cursor.max === 0 && cursor.view_at === 0);
    } else if (data.page && typeof data.page === 'object') {
      const pn = Number(data.page.pn || 1);
      const ps = Number(data.page.ps || items.length || 20);
      const total = Number(data.page.total || 0);
      hasMore = total > 0 ? pn * ps < total : items.length > 0;
    } else {
      hasMore = items.length > 0;
    }

    const payload = {
      seq: ++seqCounter,
      url: meta.url,
      isSearch: meta.isSearch,
      keyword: meta.keyword,
      queryBusiness: meta.queryBusiness,
      hasMore,
      cursor,
      items,
      replayed: false,
      ts: Date.now()
    };

    if (buffer.length >= MAX_BUFFER) buffer.shift();
    buffer.push(payload);
    emit(EVT.DATA, payload);
  }

  // Handshake replay when ISOLATED script finishes registering listeners
  window.addEventListener(EVT.READY, function () {
    for (let i = 0; i < buffer.length; i++) {
      emit(EVT.DATA, Object.assign({}, buffer[i], { replayed: true }));
    }
  });

  // Hook window.fetch
  const rawFetch = window.fetch;
  if (typeof rawFetch === 'function') {
    window.fetch = function (...args) {
      const meta = matchHistoryApi(resolveUrl(args[0]));
      if (meta) {
        emit(EVT.REQ_START, { url: meta.url, isSearch: meta.isSearch, ts: Date.now() });
      }
      const promise = rawFetch.apply(this, args);
      if (!meta) return promise;

      promise
        .then((res) => {
          if (!res) return;
          if (res.status === 412) {
            processResponse(meta, null, 412);
            return;
          }
          res
            .clone()
            .json()
            .then((json) => processResponse(meta, json, res.status))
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
    this.__biliHistMeta = matchHistoryApi(resolveUrl(url));
    return rawOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    const meta = this.__biliHistMeta;
    if (meta) {
      emit(EVT.REQ_START, { url: meta.url, isSearch: meta.isSearch, ts: Date.now() });
      this.addEventListener('load', function () {
        try {
          if (this.status === 412) {
            processResponse(meta, null, 412);
            return;
          }
          let json = null;
          if (this.responseType === 'json' && this.response) {
            json = this.response;
          } else if (typeof this.responseText === 'string' && this.responseText) {
            json = JSON.parse(this.responseText);
          }
          if (json) processResponse(meta, json, this.status);
        } catch (_) {}
      });
    }
    return rawSend.apply(this, args);
  };

  emit(EVT.ALIVE, { ts: Date.now() });
})();
