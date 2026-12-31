/**
 * ISOLATED World Content Script for Bilibili History Page (/history & /account/history) — Clean V2.
 *
 * Modular Architecture:
 * 1. MetadataIndex     — Multi-key index (ep > bv > av > ss > live/cv/rl/opus/cheese) + DOM fallback
 * 2. CardTracker       — Zero-reflow incremental rAF DOM scanner + O(G) Chinese/Arabic date-group hiding
 * 3. NativeLayout      — Mounts bar cleanly below 综合/视频/直播/专栏 & above timeline rail, pixel-aligned
 * 4. AutoFetchEngine   — Zero-scroll-jump, zero-skeleton-flash controlled pagination (5-page cap, 412 guard)
 * 5. NativeSearchGuard — Auto-resets to "全部历史" when native search is active
 */
(function () {
  'use strict';

  if (window.__BILI_HIST_EXT_ISOLATED_INSTALLED__) return;
  window.__BILI_HIST_EXT_ISOLATED_INSTALLED__ = true;

  const EVT = Object.freeze({
    DATA: 'BILI_EXT_HISTORY_DATA',
    READY: 'BILI_EXT_HISTORY_READY',
    ALIVE: 'BILI_EXT_HISTORY_INTERCEPTOR_ALIVE',
    REQ_START: 'BILI_EXT_HISTORY_REQUEST_START',
    RATE_LIMIT: 'BILI_EXT_HISTORY_RATE_LIMITED'
  });

  const CONFIG = Object.freeze({
    MIN_VISIBLE_CARDS: 8,
    MAX_AUTO_FETCH_PAGES: 5,
    COOLDOWN_MS: 1100,
    TRIGGER_WINDOW_MS: 260,
    REQUEST_TIMEOUT_MS: 6000
  });

  const TABS = Object.freeze([
    { id: 'all', label: '全部历史' },
    { id: 'video', label: '普通视频' },
    { id: 'anime', label: '番剧动漫' },
    { id: 'film_tv', label: '影视综' }
  ]);

  const ANIME_BADGES = new Set(['番剧', '国创', '动漫', '动画']);
  const FILM_TV_BADGES = new Set([
    '电影', '纪录片', '综艺', '电视剧', '剧集', '影视',
    '网剧', '短剧', '英美剧', '韩剧', '日剧', '港台剧', '泰剧'
  ]);
  const OTHER_BADGES = new Set(['直播', '直播中', '未开播', '专栏', '课堂']);

  const DATE_HEADING_RE = /^(今天|昨天|前天|近一周|本周|上周|近一月|本月|更早|[一二三四五六七八九十两\d]+天前|[一二三四五六七八九十两\d]+周前|[一二三四五六七八九十两\d]+个月前|[一二三四五六七八九十两\d]+月前|\d{4}[-/.年]\d{1,2}(?:[-/.月]\d{1,2}日?)?|\d{1,2}月\d{1,2}日)$/;
  const EXCLUDED_SELECTOR = '#bili-hist-ext-bar, #bili-hist-ext-footer, #bili-hist-ext-spacer, #biliMainHeader, .bili-header, .international-header, header, nav, footer';
  const PRIORITY_PREFIXES = ['ep:', 'bv:', 'av:', 'ss:', 'live:', 'cv:', 'rl:', 'opus:', 'cheese_'];

  // ===========================================================================
  // 1. MetadataIndex
  // ===========================================================================

  const seenSeq = new Set();
  const metaIndex = new Map(); // key -> { category, business, badge }

  function classifyMetaItem(item) {
    const business = (item.business || '').toLowerCase();
    const badge = (item.badge || '').trim();
    const tag = (item.tag_name || '').trim();

    if (business === 'archive') return 'video';
    if (business === 'pgc') {
      if (FILM_TV_BADGES.has(badge) || /电影|纪录片|综艺|电视剧|剧集|影视/.test(badge)) return 'film_tv';
      if (ANIME_BADGES.has(badge) || /番剧|国创|动漫|动画/.test(badge)) return 'anime';
      if (/电影|纪录片|综艺|电视剧|剧集|影视/.test(tag)) return 'film_tv';
      if (/番剧|国创|动漫|动画/.test(tag)) return 'anime';
      return 'anime';
    }
    return 'other';
  }

  function extractKeysFromUrl(href) {
    if (!href || typeof href !== 'string') return null;
    if (
      !href.includes('/video/') &&
      !href.includes('/bangumi/play/') &&
      !href.includes('live.bilibili.com/') &&
      !href.includes('/read/') &&
      !href.includes('/opus/') &&
      !href.includes('/cheese/play/')
    ) {
      return null;
    }

    const keys = [];
    const ep = href.match(/\/bangumi\/play\/ep(\d+)/i);
    if (ep) keys.push('ep:' + ep[1]);
    const bv = href.match(/\/video\/(BV[0-9A-Za-z]{10})/i);
    if (bv) keys.push('bv:' + bv[1].toLowerCase());
    const av = href.match(/\/video\/av(\d+)/i);
    if (av) keys.push('av:' + av[1]);
    const ss = href.match(/\/bangumi\/play\/ss(\d+)/i);
    if (ss) keys.push('ss:' + ss[1]);
    const live = href.match(/live\.bilibili\.com\/(?:blanc\/)?(\d+)/i);
    if (live) keys.push('live:' + live[1]);
    const cv = href.match(/\/read\/cv(\d+)/i);
    if (cv) keys.push('cv:' + cv[1]);
    const rl = href.match(/\/read\/readlist\/rl(\d+)/i);
    if (rl) keys.push('rl:' + rl[1]);
    const opus = href.match(/\/opus\/(\d+)/i);
    if (opus) keys.push('opus:' + opus[1]);
    const cep = href.match(/\/cheese\/play\/ep(\d+)/i);
    if (cep) keys.push('cheese_ep:' + cep[1]);
    const css = href.match(/\/cheese\/play\/ss(\d+)/i);
    if (css) keys.push('cheese_ss:' + css[1]);

    return keys.length > 0 ? keys : null;
  }

  function indexMetaItem(item) {
    const entry = {
      category: classifyMetaItem(item),
      business: item.business,
      badge: item.badge
    };

    const keys = new Set();
    if (item.epid) keys.add('ep:' + item.epid);
    if (item.bvid) keys.add('bv:' + item.bvid.toLowerCase());
    if (item.avid) keys.add('av:' + item.avid);
    if (item.ssid) keys.add('ss:' + item.ssid);

    if (item.business === 'live' && item.oid) keys.add('live:' + item.oid);
    if (item.business === 'article' && item.oid) keys.add('cv:' + item.oid);
    if (item.business === 'article-list' && item.oid) keys.add('rl:' + item.oid);
    if (item.business === 'cheese') {
      if (item.epid) keys.add('cheese_ep:' + item.epid);
      if (item.oid) keys.add('cheese_ss:' + item.oid);
    }

    const urlKeys = extractKeysFromUrl(item.uri);
    if (urlKeys) {
      for (let i = 0; i < urlKeys.length; i++) keys.add(urlKeys[i]);
    }

    keys.forEach((k) => {
      if (k.startsWith('ss:') && metaIndex.has(k)) return;
      metaIndex.set(k, entry);
    });
  }

  function sortKeys(keys) {
    if (keys.length <= 1) return keys;
    return keys.sort((a, b) => {
      const ia = PRIORITY_PREFIXES.findIndex((p) => a.startsWith(p));
      const ib = PRIORITY_PREFIXES.findIndex((p) => b.startsWith(p));
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  }

  // ===========================================================================
  // 2. CardTracker & Date-Group Counters (Zero-Reflow Incremental Scanner)
  // ===========================================================================

  const cardRegistry = new Map(); // cardEl -> { keys, category, fromFallback, groupEl, parentEl }
  const knownGrids = new WeakSet();
  const parentToGroup = new WeakMap();
  const groupCounters = new Map(); // groupEl -> { total, video, anime, film_tv, other }
  const flatTimelineParents = new Set();

  const totalCounts = { all: 0, video: 0, anime: 0, film_tv: 0, other: 0 };

  let activeTab = 'all';
  let hasMore = true;
  let rateLimited = false;
  let isNativeSearchActive = false;

  let listHostEl = null;
  let filterBarEl = null;
  let footerBarEl = null;
  let spacerEl = null;

  function isExcluded(el) {
    return !el || el.nodeType !== 1 || Boolean(el.closest(EXCLUDED_SELECTOR));
  }

  function cleanDateText(raw) {
    return String(raw || '').replace(/[\s·•○●◦・]/g, '').trim();
  }

  function isDateHeading(el) {
    if (!el || el.nodeType !== 1 || el.hasAttribute('data-bili-ext-card')) return false;
    const text = cleanDateText(el.textContent);
    if (!text || text.length > 16 || !DATE_HEADING_RE.test(text)) return false;
    return !el.querySelector('a[href*="/video/"], a[href*="/bangumi/"], input');
  }

  function getFirstContentKey(el) {
    if (!el || el.nodeType !== 1) return null;
    if (el.tagName === 'A') {
      const k = extractKeysFromUrl(el.getAttribute('href') || '');
      return k ? k[0] : null;
    }
    const links = el.getElementsByTagName('a');
    for (let i = 0; i < links.length; i++) {
      const k = extractKeysFromUrl(links[i].getAttribute('href') || '');
      if (k) return k[0];
    }
    return null;
  }

  function findCardRoot(anchor, primaryKey) {
    const existing = anchor.closest('[data-bili-ext-card]');
    if (existing) return existing;

    const classic = anchor.closest('li.history-record');
    if (classic) return classic;

    let cur = anchor;
    for (let depth = 0; depth < 7; depth++) {
      const parent = cur.parentElement;
      if (
        !parent ||
        parent === document.body ||
        parent === document.documentElement ||
        parent.tagName === 'MAIN' ||
        parent.tagName === 'SECTION' ||
        parent.id === 'app'
      ) {
        break;
      }

      if (parent.tagName === 'UL' || parent.tagName === 'OL' || knownGrids.has(parent)) {
        return cur;
      }

      const prev = cur.previousElementSibling;
      const next = cur.nextElementSibling;

      if (prev) {
        if (prev.hasAttribute('data-bili-ext-card')) {
          knownGrids.add(parent);
          return cur;
        }
        const pk = getFirstContentKey(prev);
        if (pk && pk !== primaryKey) {
          knownGrids.add(parent);
          return cur;
        }
      }

      if (next) {
        if (next.hasAttribute('data-bili-ext-card')) {
          knownGrids.add(parent);
          return cur;
        }
        const nk = getFirstContentKey(next);
        if (nk && nk !== primaryKey) {
          knownGrids.add(parent);
          return cur;
        }
      }

      if ((prev && isDateHeading(prev)) || (next && isDateHeading(next))) {
        return cur;
      }

      // Single-card date section: stop before climbing into the grid wrapper beside a date label
      if (!prev && !next && parent.parentElement) {
        const pPrev = parent.previousElementSibling;
        const pNext = parent.nextElementSibling;
        const gFirst = parent.parentElement.firstElementChild;
        if (
          (pPrev && isDateHeading(pPrev)) ||
          (pNext && isDateHeading(pNext)) ||
          (gFirst && gFirst !== parent && isDateHeading(gFirst))
        ) {
          knownGrids.add(parent);
          return cur;
        }
      }

      cur = parent;
    }

    return cur;
  }

  function findDateGroup(cardParent) {
    if (!cardParent) return null;
    if (parentToGroup.has(cardParent)) return parentToGroup.get(cardParent);

    let found = null;
    let node = cardParent;
    for (let depth = 0; depth < 5; depth++) {
      if (!node || node === document.body || node === document.documentElement || node.id === 'app') break;
      if (filterBarEl && node.contains(filterBarEl)) break;
      if (node.querySelector('input[type="text"], input[type="search"]')) break;

      let headings = 0;
      const children = node.children;
      for (let i = 0; i < children.length; i++) {
        const ch = children[i];
        if (isDateHeading(ch)) {
          headings++;
        } else if (ch.children.length > 0 && ch.children.length <= 5 && !ch.hasAttribute('data-bili-ext-card')) {
          const txt = cleanDateText(ch.textContent);
          if (txt && txt.length <= 16 && DATE_HEADING_RE.test(txt) && !ch.querySelector('a[href*="/video/"], a[href*="/bangumi/"]')) {
            headings++;
          }
        }
      }

      if (headings === 1) {
        found = node;
        break;
      }
      if (headings > 1) break;
      node = node.parentElement;
    }

    parentToGroup.set(cardParent, found);
    return found;
  }

  function classifyByDomFallback(cardEl, keys) {
    if (keys.some((k) => k.startsWith('live:') || k.startsWith('cv:') || k.startsWith('rl:') || k.startsWith('opus:') || k.startsWith('cheese_'))) {
      return 'other';
    }

    const nodes = cardEl.querySelectorAll('span, div, i, em');
    const lim = Math.min(nodes.length, 40);
    for (let i = 0; i < lim; i++) {
      const n = nodes[i];
      if (n.children.length > 0) continue;
      const t = (n.textContent || '').trim();
      if (!t || t.length > 6) continue;
      if (OTHER_BADGES.has(t)) return 'other';
      if (FILM_TV_BADGES.has(t)) return 'film_tv';
      if (ANIME_BADGES.has(t)) return 'anime';
    }

    if (keys.some((k) => k.startsWith('ep:') || k.startsWith('ss:'))) return 'anime';
    if (keys.some((k) => k.startsWith('bv:') || k.startsWith('av:'))) return 'video';
    return 'other';
  }

  function resolveCategory(cardEl, keys) {
    for (let i = 0; i < keys.length; i++) {
      const meta = metaIndex.get(keys[i]);
      if (meta) return { category: meta.category, fromFallback: false };
    }
    return { category: classifyByDomFallback(cardEl, keys), fromFallback: true };
  }

  function adjustCounts(rec, delta) {
    totalCounts.all += delta;
    if (totalCounts[rec.category] !== undefined) totalCounts[rec.category] += delta;

    if (!rec.groupEl) return;
    let gc = groupCounters.get(rec.groupEl);
    if (!gc && delta > 0) {
      gc = { total: 0, video: 0, anime: 0, film_tv: 0, other: 0 };
      groupCounters.set(rec.groupEl, gc);
    }
    if (!gc) return;
    gc.total += delta;
    if (gc[rec.category] !== undefined) gc[rec.category] += delta;
    if (gc.total <= 0) {
      rec.groupEl.removeAttribute('data-bili-ext-group-hidden');
      groupCounters.delete(rec.groupEl);
    }
  }

  function tagGridContainer(parentEl) {
    if (!parentEl || parentEl.hasAttribute('data-bili-ext-grid')) return;
    const ch = parentEl.children;
    const lim = Math.min(ch.length, 6);
    for (let i = 0; i < lim; i++) {
      if (isDateHeading(ch[i])) return;
    }
    parentEl.setAttribute('data-bili-ext-grid', '1');
  }

  function registerCard(cardEl, keys) {
    sortKeys(keys);
    const { category, fromFallback } = resolveCategory(cardEl, keys);
    const parentEl = cardEl.parentElement;
    const groupEl = findDateGroup(parentEl);

    if (!groupEl && parentEl && (parentEl.tagName === 'UL' || parentEl.classList.contains('history-list'))) {
      flatTimelineParents.add(parentEl);
    } else {
      tagGridContainer(parentEl);
    }

    const rec = { keys, category, fromFallback, groupEl, parentEl };
    cardRegistry.set(cardEl, rec);
    cardEl.setAttribute('data-bili-ext-card', category);
    adjustCounts(rec, +1);
  }

  function updateCardCategory(cardEl, rec, nextCat, fromFallback) {
    if (rec.category === nextCat) {
      rec.fromFallback = fromFallback;
      return false;
    }
    adjustCounts(rec, -1);
    rec.category = nextCat;
    rec.fromFallback = fromFallback;
    cardEl.setAttribute('data-bili-ext-card', nextCat);
    adjustCounts(rec, +1);
    return true;
  }

  function scanRoot(rootEl) {
    if (!rootEl || rootEl.nodeType !== 1 || !rootEl.isConnected || isExcluded(rootEl)) return 0;

    const links = rootEl.tagName === 'A' ? [rootEl] : rootEl.getElementsByTagName('a');
    const newlyFound = new Map();

    for (let i = 0; i < links.length; i++) {
      const a = links[i];
      if (isExcluded(a)) continue;
      const keys = extractKeysFromUrl(a.getAttribute('href') || '');
      if (!keys) continue;

      const root = findCardRoot(a, keys[0]);
      if (!root || isExcluded(root)) continue;

      if (cardRegistry.has(root)) {
        const rec = cardRegistry.get(root);
        let merged = false;
        for (let j = 0; j < keys.length; j++) {
          if (!rec.keys.includes(keys[j])) {
            rec.keys.push(keys[j]);
            merged = true;
          }
        }
        if (merged && rec.fromFallback) {
          sortKeys(rec.keys);
          const next = resolveCategory(root, rec.keys);
          if (!next.fromFallback) updateCardCategory(root, rec, next.category, false);
        }
        continue;
      }

      let keySet = newlyFound.get(root);
      if (!keySet) {
        keySet = new Set();
        newlyFound.set(root, keySet);
      }
      for (let j = 0; j < keys.length; j++) keySet.add(keys[j]);
    }

    let added = 0;
    newlyFound.forEach((keySet, cardEl) => {
      registerCard(cardEl, Array.from(keySet));
      added++;
    });
    return added;
  }

  function pruneDetached() {
    let removed = 0;
    cardRegistry.forEach((rec, cardEl) => {
      if (!cardEl.isConnected) {
        adjustCounts(rec, -1);
        cardRegistry.delete(cardEl);
        removed++;
      }
    });
    flatTimelineParents.forEach((p) => {
      if (!p.isConnected) flatTimelineParents.delete(p);
    });
    return removed;
  }

  function upgradeFallbackCards() {
    let changed = 0;
    cardRegistry.forEach((rec, cardEl) => {
      if (!rec.fromFallback) return;
      for (let i = 0; i < rec.keys.length; i++) {
        const meta = metaIndex.get(rec.keys[i]);
        if (meta) {
          if (updateCardCategory(cardEl, rec, meta.category, false)) changed++;
          break;
        }
      }
    });
    return changed;
  }

  function getVisibleCount() {
    return activeTab === 'all' ? totalCounts.all : totalCounts[activeTab] || 0;
  }

  function syncEmptyGroupsAndSkeletons() {
    groupCounters.forEach((gc, groupEl) => {
      if (!groupEl.isConnected) {
        groupCounters.delete(groupEl);
        return;
      }
      const hide = activeTab !== 'all' && gc.total > 0 && (gc[activeTab] || 0) === 0;
      if (hide) {
        if (groupEl.getAttribute('data-bili-ext-group-hidden') !== '1') {
          groupEl.setAttribute('data-bili-ext-group-hidden', '1');
        }
      } else if (groupEl.hasAttribute('data-bili-ext-group-hidden')) {
        groupEl.removeAttribute('data-bili-ext-group-hidden');
      }
    });

    // Host-level pass: hide any non-matching timeline section wrappers + tag linkless skeleton blocks
    if (listHostEl && listHostEl.isConnected) {
      const children = listHostEl.children;
      for (let i = 0; i < children.length; i++) {
        const ch = children[i];
        if (ch === filterBarEl || ch === footerBarEl || ch === spacerEl) continue;
        if (groupCounters.has(ch) || ch.hasAttribute('data-bili-ext-card')) continue;

        const inside = ch.querySelectorAll('[data-bili-ext-card]');
        if (inside.length === 0) {
          if (!ch.querySelector('a[href], img, button, input') && (ch.textContent || '').trim() === '' && ch.children.length > 0) {
            ch.setAttribute('data-bili-ext-skeleton', '1');
          }
          continue;
        }

        if (activeTab === 'all') {
          ch.removeAttribute('data-bili-ext-group-hidden');
          continue;
        }

        let hasMatch = false;
        for (let j = 0; j < inside.length; j++) {
          if (inside[j].getAttribute('data-bili-ext-card') === activeTab) {
            hasMatch = true;
            break;
          }
        }
        if (!hasMatch) ch.setAttribute('data-bili-ext-group-hidden', '1');
        else ch.removeAttribute('data-bili-ext-group-hidden');
      }
    }

    // Classic flat timeline fallback
    flatTimelineParents.forEach((parent) => {
      const children = parent.children;
      let label = null;
      let hasVis = false;
      let count = 0;
      const flush = () => {
        if (!label) return;
        if (activeTab !== 'all' && count > 0 && !hasVis) label.setAttribute('data-bili-ext-group-hidden', '1');
        else label.removeAttribute('data-bili-ext-group-hidden');
      };
      for (let i = 0; i < children.length; i++) {
        const ch = children[i];
        const cat = ch.getAttribute('data-bili-ext-card');
        if (cat) {
          count++;
          if (activeTab === 'all' || cat === activeTab) hasVis = true;
        } else if (isDateHeading(ch)) {
          flush();
          label = ch;
          hasVis = false;
          count = 0;
        }
      }
      flush();
    });
  }

  // ===========================================================================
  // 3. NativeLayout (Placement Above Timeline Rail + Pixel Alignment)
  // ===========================================================================

  let tabButtons = null;
  let statusEl = null;
  let footerMsgEl = null;
  let footerSpinnerEl = null;
  let footerTextEl = null;
  let loadMoreBtnEl = null;
  let nativeAnchor = null;
  let lastAlignedHost = null;
  let resizeTimer = null;

  function findCommonAncestor(elements) {
    if (!elements || elements.length === 0) return null;
    let ancestor = elements[0].parentElement;
    const lim = Math.min(elements.length, 24);
    while (ancestor && ancestor !== document.body) {
      let ok = true;
      for (let i = 1; i < lim; i++) {
        if (!ancestor.contains(elements[i])) {
          ok = false;
          break;
        }
      }
      if (ok) return ancestor;
      ancestor = ancestor.parentElement;
    }
    return elements[0].parentElement;
  }

  function ensureListHost() {
    if (listHostEl && listHostEl.isConnected && cardRegistry.size > 0) {
      let allInside = true;
      groupCounters.forEach((_gc, g) => {
        if (g.isConnected && !listHostEl.contains(g)) allInside = false;
      });
      if (allInside) return listHostEl;
    }
    if (cardRegistry.size === 0) return listHostEl;

    const samples = [];
    groupCounters.forEach((_gc, g) => {
      if (g.isConnected) samples.push(g);
    });
    if (samples.length === 0) {
      for (const el of cardRegistry.keys()) {
        if (el.isConnected) {
          samples.push(el);
          if (samples.length >= 12) break;
        }
      }
    }

    const common = findCommonAncestor(samples);
    if (common && common !== document.body && common !== document.documentElement) {
      const maybeGroup = findDateGroup(common);
      const next = maybeGroup && maybeGroup.parentElement && maybeGroup.parentElement !== document.body
        ? maybeGroup.parentElement
        : common;

      if (listHostEl && listHostEl !== next) listHostEl.removeAttribute('data-bili-ext-host');
      listHostEl = next;
      listHostEl.setAttribute('data-bili-ext-host', '1');
    }
    return listHostEl;
  }

  function findNativeTabsAnchor() {
    if (nativeAnchor && nativeAnchor.barRow.isConnected && nativeAnchor.alignEl.isConnected) {
      return nativeAnchor;
    }

    let zonghe = null;
    let shipin = null;
    const nodes = document.querySelectorAll('div, span, a, li, button');
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (el.children.length > 2 || el.offsetParent === null || isExcluded(el)) continue;
      if (el.closest('[data-bili-ext-card]')) continue;
      const txt = (el.textContent || '').trim();
      if (txt === '综合' && !zonghe) zonghe = el;
      else if (txt === '视频' && !shipin) shipin = el;
      if (zonghe && shipin) break;
    }
    if (!zonghe || !shipin) return null;

    let common = zonghe.parentElement;
    while (common && common !== document.body && !common.contains(shipin)) {
      common = common.parentElement;
    }
    if (!common || common === document.body) return null;

    let barRow = common;
    for (let depth = 0; depth < 4; depth++) {
      const parent = barRow.parentElement;
      if (!parent || parent === document.body || parent.id === 'app') break;
      if (parent.querySelector('[data-bili-ext-card], a[href*="/video/BV"], a[href*="/bangumi/play/"]')) break;
      const style = window.getComputedStyle(parent);
      const isRowFlex = (style.display === 'flex' || style.display === 'inline-flex') && style.flexDirection.startsWith('row');
      if (!isRowFlex && (parent.textContent || '').includes('历史记录')) break;
      barRow = parent;
    }

    nativeAnchor = { barRow, alignEl: zonghe };
    return nativeAnchor;
  }

  function syncBarAlignment() {
    if (!filterBarEl || !filterBarEl.isConnected) return;
    const anchor = findNativeTabsAnchor();
    if (!anchor) {
      filterBarEl.style.paddingLeft = '';
      filterBarEl.style.paddingRight = '';
      return;
    }
    const barRect = filterBarEl.getBoundingClientRect();
    const refRect = anchor.alignEl.getBoundingClientRect();
    const leftPad = Math.max(0, Math.round(refRect.left - barRect.left));
    let rightPad = 0;
    if (listHostEl && listHostEl.isConnected) {
      rightPad = Math.max(0, Math.round(barRect.right - listHostEl.getBoundingClientRect().right));
    }
    filterBarEl.style.paddingLeft = leftPad > 2 ? leftPad + 'px' : '';
    filterBarEl.style.paddingRight = rightPad > 2 ? rightPad + 'px' : '';
  }

  function ensureFilterBar(hostEl) {
    if (!filterBarEl) {
      filterBarEl = document.createElement('div');
      filterBarEl.id = 'bili-hist-ext-bar';
      filterBarEl.className = 'bili-hist-ext-bar';

      const tabsWrap = document.createElement('div');
      tabsWrap.className = 'bili-hist-ext-tabs';
      tabsWrap.setAttribute('role', 'tablist');
      tabsWrap.setAttribute('aria-label', '历史记录分类筛选');

      tabButtons = new Map();
      TABS.forEach((t) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'bili-hist-ext-tab';
        btn.dataset.tab = t.id;
        btn.setAttribute('role', 'tab');

        const label = document.createElement('span');
        label.textContent = t.label;
        const count = document.createElement('span');
        count.className = 'bili-hist-ext-tab-count';
        count.textContent = '0';

        btn.appendChild(label);
        btn.appendChild(count);
        btn.addEventListener('click', () => onSelectTab(t.id));
        tabsWrap.appendChild(btn);
        tabButtons.set(t.id, { btn, count });
      });

      const rightWrap = document.createElement('div');
      rightWrap.className = 'bili-hist-ext-right';

      statusEl = document.createElement('span');
      statusEl.className = 'bili-hist-ext-status';

      const statsBtn = document.createElement('button');
      statsBtn.type = 'button';
      statsBtn.className = 'bili-hist-ext-stats-btn';
      statsBtn.title = '打开影视与番剧完播打卡统计（支持补录历史记录）';
      statsBtn.textContent = '影视打卡统计 ›';
      statsBtn.addEventListener('click', () => {
        try {
          chrome.runtime.sendMessage({ type: 'OPEN_STATS_PAGE' });
        } catch (_) {}
      });

      rightWrap.appendChild(statusEl);
      rightWrap.appendChild(statsBtn);
      filterBarEl.appendChild(tabsWrap);
      filterBarEl.appendChild(rightWrap);

      window.addEventListener('resize', () => {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(syncBarAlignment, 150);
      });
    }

    const anchor = findNativeTabsAnchor();
    if (anchor && anchor.barRow.parentElement) {
      const parent = anchor.barRow.parentElement;
      if (filterBarEl.parentElement !== parent || filterBarEl.previousSibling !== anchor.barRow) {
        parent.insertBefore(filterBarEl, anchor.barRow.nextSibling);
        requestAnimationFrame(syncBarAlignment);
      }
      return;
    }

    if (hostEl && hostEl.parentElement && filterBarEl.nextSibling !== hostEl) {
      hostEl.parentElement.insertBefore(filterBarEl, hostEl);
    }
  }

  function findInternalSentinel(container) {
    if (!container) return null;
    const ch = container.children;
    for (let i = ch.length - 1; i >= Math.max(0, ch.length - 4); i--) {
      const node = ch[i];
      if (node === footerBarEl || node === spacerEl || node === filterBarEl) continue;
      if (node.hasAttribute('data-bili-ext-card') || node.querySelector('[data-bili-ext-card]')) break;
      const cls = String(node.className || '').toLowerCase();
      const txt = (node.textContent || '').trim();
      if (/load|more|sentinel|observer|bottom|end|tip|empty|footer|skeleton/.test(cls) || /加载|没有更多|到底/.test(txt) || !node.querySelector('a[href]')) {
        return node;
      }
    }
    return null;
  }

  function ensureFooterAndSpacer(hostEl) {
    if (!footerBarEl) {
      footerBarEl = document.createElement('div');
      footerBarEl.id = 'bili-hist-ext-footer';
      footerBarEl.className = 'bili-hist-ext-footer';
      footerBarEl.style.display = 'none';

      footerMsgEl = document.createElement('div');
      footerMsgEl.className = 'bili-hist-ext-footer-msg';

      footerSpinnerEl = document.createElement('span');
      footerSpinnerEl.className = 'bili-hist-ext-spinner';
      footerSpinnerEl.style.display = 'none';

      footerTextEl = document.createElement('span');
      footerMsgEl.appendChild(footerSpinnerEl);
      footerMsgEl.appendChild(footerTextEl);

      loadMoreBtnEl = document.createElement('button');
      loadMoreBtnEl.type = 'button';
      loadMoreBtnEl.className = 'bili-hist-ext-load-more-btn';
      loadMoreBtnEl.style.display = 'none';
      loadMoreBtnEl.textContent = '点击继续查找更多';
      loadMoreBtnEl.addEventListener('click', onClickManualLoadMore);

      footerBarEl.appendChild(footerMsgEl);
      footerBarEl.appendChild(loadMoreBtnEl);
    }

    if (!spacerEl) {
      spacerEl = document.createElement('div');
      spacerEl.id = 'bili-hist-ext-spacer';
      spacerEl.className = 'bili-hist-ext-spacer';
      spacerEl.setAttribute('aria-hidden', 'true');
    }

    if (!hostEl) return;

    const sentinel = findInternalSentinel(hostEl);
    if (sentinel && sentinel.parentElement === hostEl) {
      if (footerBarEl.parentElement !== hostEl || footerBarEl.nextSibling !== spacerEl) {
        hostEl.insertBefore(footerBarEl, sentinel);
        hostEl.insertBefore(spacerEl, sentinel);
      }
    } else if (hostEl.parentElement) {
      const parent = hostEl.parentElement;
      if (footerBarEl.parentElement !== parent || footerBarEl.previousSibling !== hostEl) {
        parent.insertBefore(footerBarEl, hostEl.nextSibling);
        parent.insertBefore(spacerEl, footerBarEl.nextSibling);
      }
    }
  }

  function renderControls() {
    const vis = getVisibleCount();

    if (tabButtons) {
      tabButtons.forEach(({ btn, count }, id) => {
        const active = id === activeTab;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
        count.textContent = String(totalCounts[id] || 0);
      });
    }

    if (statusEl) {
      if (rateLimited) {
        statusEl.textContent = '触发限流，已暂停自动加载';
        statusEl.className = 'bili-hist-ext-status is-warn';
      } else if (isNativeSearchActive && activeTab === 'all') {
        statusEl.textContent = '原生搜索中，已展示全部结果';
        statusEl.className = 'bili-hist-ext-status';
      } else if (activeTab === 'all') {
        statusEl.textContent = `已加载 ${totalCounts.all} 条`;
        statusEl.className = 'bili-hist-ext-status';
      } else if (requestInFlight) {
        statusEl.textContent = `查找第 ${Math.min(autoFetchCount + 1, batchLimit)} 页…`;
        statusEl.className = 'bili-hist-ext-status is-loading';
      } else {
        statusEl.textContent = `显示 ${vis} / ${totalCounts.all} 条`;
        statusEl.className = 'bili-hist-ext-status';
      }
    }

    if (!footerBarEl) return;
    if (activeTab === 'all') {
      footerBarEl.style.display = 'none';
      return;
    }

    footerBarEl.style.display = 'flex';
    footerSpinnerEl.style.display = 'none';
    loadMoreBtnEl.style.display = 'none';

    if (rateLimited) {
      footerTextEl.textContent = '检测到 B站接口触发风控限流 (412)，已暂停自动补拉，请稍后再试。';
      loadMoreBtnEl.textContent = '重试加载更多';
      loadMoreBtnEl.style.display = 'inline-flex';
      return;
    }
    if (isNativeSearchActive) {
      footerTextEl.textContent = `原生搜索结果中匹配 ${vis} 条当前分类记录。`;
      return;
    }
    if (!hasMore) {
      footerTextEl.textContent = `已加载全部云端历史，当前分类共 ${vis} 条。`;
      return;
    }
    if (requestInFlight) {
      footerSpinnerEl.style.display = 'inline-block';
      footerTextEl.textContent = `当前已找到 ${vis} 条，正在安静补拉下一页…`;
      return;
    }
    if (vis < CONFIG.MIN_VISIBLE_CARDS && autoFetchCount >= batchLimit) {
      footerTextEl.textContent = `当前分类仅找到 ${vis} 条（已连续自动补拉 ${autoFetchCount} 页，为防止 412 风控已暂停）。`;
      loadMoreBtnEl.textContent = '点击继续查找更多';
      loadMoreBtnEl.style.display = 'inline-flex';
      return;
    }
    if (vis < CONFIG.MIN_VISIBLE_CARDS && !isViewportFilled()) {
      footerSpinnerEl.style.display = 'inline-block';
      footerTextEl.textContent = `当前已找到 ${vis} 条，准备继续查找…`;
      return;
    }

    footerTextEl.textContent = `当前已展示 ${vis} 条匹配记录。`;
    loadMoreBtnEl.textContent = '继续查找更多历史';
    loadMoreBtnEl.style.display = 'inline-flex';
  }

  // ===========================================================================
  // 4. AutoFetchEngine (Zero-Scroll-Jump, Zero-Flash Anti-Collapse Protection)
  // ===========================================================================

  let autoFetchCount = 0;
  let batchLimit = CONFIG.MAX_AUTO_FETCH_PAGES;
  let targetVisible = CONFIG.MIN_VISIBLE_CARDS;
  let requestInFlight = false;
  let isTriggering = false;
  let lastReqTs = 0;
  let cooldownTimer = null;
  let triggerTimer = null;
  let timeoutTimer = null;

  function isViewportFilled() {
    if (!footerBarEl || !footerBarEl.isConnected) return false;
    return footerBarEl.getBoundingClientRect().top >= window.innerHeight - 20;
  }

  function updateSpacer() {
    if (!spacerEl) return;
    if (activeTab === 'all' || isTriggering) {
      if (spacerEl.style.height !== '0px') spacerEl.style.height = '0px';
      return;
    }

    const vis = getVisibleCount();
    const shield = rateLimited || autoFetchCount >= batchLimit || requestInFlight || vis < CONFIG.MIN_VISIBLE_CARDS;
    if (!shield) {
      if (spacerEl.style.height !== '0px') spacerEl.style.height = '0px';
      return;
    }

    // Pad only enough to push native bottom sentinel ~180px past viewport fold
    const footerBottom = footerBarEl && footerBarEl.isConnected ? footerBarEl.getBoundingClientRect().bottom : 0;
    const needed = Math.round(Math.max(0, window.innerHeight - footerBottom) + 180) + 'px';
    if (spacerEl.style.height !== needed) spacerEl.style.height = needed;
  }

  function endTriggerWindow() {
    if (triggerTimer) {
      clearTimeout(triggerTimer);
      triggerTimer = null;
    }
    if (!isTriggering) return;
    isTriggering = false;
    updateSpacer();
  }

  function triggerOnePage() {
    const vis = getVisibleCount();
    if (
      activeTab === 'all' ||
      !hasMore ||
      rateLimited ||
      isNativeSearchActive ||
      requestInFlight ||
      autoFetchCount >= batchLimit ||
      vis >= targetVisible
    ) {
      renderControls();
      updateSpacer();
      return;
    }

    if (targetVisible <= CONFIG.MIN_VISIBLE_CARDS && isViewportFilled()) {
      renderControls();
      updateSpacer();
      return;
    }

    const elapsed = Date.now() - lastReqTs;
    if (elapsed < CONFIG.COOLDOWN_MS) {
      scheduleAutoFetch(CONFIG.COOLDOWN_MS - elapsed + 50);
      return;
    }

    autoFetchCount++;
    requestInFlight = true;
    isTriggering = true;
    lastReqTs = Date.now();

    renderControls();

    // Collapse off-screen spacer briefly so Bilibili's sentinel enters fold naturally — NEVER scrollTo!
    if (spacerEl) spacerEl.style.height = '0px';
    window.dispatchEvent(new Event('scroll'));

    triggerTimer = setTimeout(endTriggerWindow, CONFIG.TRIGGER_WINDOW_MS);

    if (timeoutTimer) clearTimeout(timeoutTimer);
    timeoutTimer = setTimeout(() => {
      if (requestInFlight) {
        requestInFlight = false;
        endTriggerWindow();
        renderControls();
        updateSpacer();
      }
    }, CONFIG.REQUEST_TIMEOUT_MS);
  }

  function scheduleAutoFetch(delayMs) {
    if (cooldownTimer) {
      clearTimeout(cooldownTimer);
      cooldownTimer = null;
    }
    const vis = getVisibleCount();
    if (
      activeTab === 'all' ||
      !hasMore ||
      rateLimited ||
      isNativeSearchActive ||
      requestInFlight ||
      vis >= targetVisible ||
      autoFetchCount >= batchLimit
    ) {
      renderControls();
      updateSpacer();
      return;
    }

    cooldownTimer = setTimeout(() => {
      cooldownTimer = null;
      triggerOnePage();
    }, Math.max(0, delayMs));
  }

  function onClickManualLoadMore() {
    if (rateLimited) rateLimited = false;
    batchLimit = autoFetchCount + CONFIG.MAX_AUTO_FETCH_PAGES;
    targetVisible = Math.max(CONFIG.MIN_VISIBLE_CARDS, getVisibleCount() + 1);
    renderControls();
    scheduleAutoFetch(120);
  }

  function onSelectTab(tabId) {
    if (activeTab === tabId) return;
    activeTab = tabId;
    autoFetchCount = 0;
    batchLimit = CONFIG.MAX_AUTO_FETCH_PAGES;
    targetVisible = CONFIG.MIN_VISIBLE_CARDS;
    requestInFlight = false;
    if (cooldownTimer) {
      clearTimeout(cooldownTimer);
      cooldownTimer = null;
    }
    if (timeoutTimer) {
      clearTimeout(timeoutTimer);
      timeoutTimer = null;
    }
    endTriggerWindow();

    // Instant O(1) pure-CSS filter flip
    document.documentElement.setAttribute('data-bili-ext-filter', activeTab);
    syncEmptyGroupsAndSkeletons();
    renderControls();
    updateSpacer();

    // If user clicked a tab while scrolled past the bar, jump back to top of filtered list once
    if (filterBarEl && filterBarEl.isConnected) {
      const top = filterBarEl.getBoundingClientRect().top;
      if (top < 60 && window.scrollY > 0) {
        window.scrollTo({ top: Math.max(0, window.scrollY + top - 76), behavior: 'instant' });
      }
    }

    if (activeTab !== 'all' && getVisibleCount() < targetVisible && hasMore && !rateLimited && !isNativeSearchActive) {
      scheduleAutoFetch(300);
    }
  }

  // ===========================================================================
  // 5. Incremental Frame Scheduler, Native Search Guard & Bootstrap
  // ===========================================================================

  const pendingRoots = new Set();
  let needsPrune = false;
  let rafId = null;
  let searchBound = false;

  function bindNativeSearch() {
    if (searchBound) return;
    const inputs = document.querySelectorAll('input[type="text"], input[type="search"], input:not([type])');
    for (let i = 0; i < inputs.length; i++) {
      const input = inputs[i];
      if (input.dataset.biliHistExtBound) continue;
      if (input.closest('#biliMainHeader, .bili-header, .international-header, #nav-searchform, header')) continue;
      const ph = (input.getAttribute('placeholder') || '').toLowerCase();
      if (!/搜索|历史|search|关键词/.test(ph)) continue;

      input.dataset.biliHistExtBound = '1';
      searchBound = true;

      const onSearchChange = () => {
        const active = (input.value || '').trim().length > 0;
        const prev = isNativeSearchActive;
        isNativeSearchActive = active;
        if (active && !prev && activeTab !== 'all') {
          onSelectTab('all');
        } else if (!active && prev) {
          hasMore = true;
          renderControls();
        }
      };

      input.addEventListener('input', onSearchChange);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') onSearchChange();
      });
    }
  }

  function flushPendingScans() {
    rafId = null;
    let mutated = false;

    if (needsPrune) {
      needsPrune = false;
      if (pruneDetached() > 0) mutated = true;
    }

    if (pendingRoots.size > 0) {
      const roots = Array.from(pendingRoots);
      pendingRoots.clear();
      for (let i = 0; i < roots.length; i++) {
        if (scanRoot(roots[i]) > 0) mutated = true;
      }
    }

    bindNativeSearch();

    const host = ensureListHost();
    if (host) {
      ensureFilterBar(host);
      ensureFooterAndSpacer(host);
      if (filterBarEl && filterBarEl.isConnected && lastAlignedHost !== host) {
        lastAlignedHost = host;
        requestAnimationFrame(syncBarAlignment);
      }
    }

    if (mutated || !filterBarEl) {
      syncEmptyGroupsAndSkeletons();
      renderControls();
      updateSpacer();
    }
  }

  function scheduleScan(rootEl, prune) {
    if (rootEl && rootEl.nodeType === 1) pendingRoots.add(rootEl);
    if (prune) needsPrune = true;
    if (rafId) return;
    rafId = requestAnimationFrame(flushPendingScans);
  }

  // Cross-world event listeners
  window.addEventListener(EVT.DATA, (e) => {
    const detail = e && e.detail;
    if (!detail || typeof detail !== 'object' || seenSeq.has(detail.seq)) return;
    seenSeq.add(detail.seq);

    if (Array.isArray(detail.items)) {
      for (let i = 0; i < detail.items.length; i++) indexMetaItem(detail.items[i]);
    }

    if (detail.isSearch) {
      isNativeSearchActive = true;
      if (activeTab !== 'all') onSelectTab('all');
    } else {
      hasMore = Boolean(detail.hasMore);
    }

    if (requestInFlight && !detail.replayed) {
      requestInFlight = false;
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      endTriggerWindow();
    }

    if (upgradeFallbackCards() > 0) {
      syncEmptyGroupsAndSkeletons();
      renderControls();
      updateSpacer();
    }

    if (!detail.replayed && activeTab !== 'all' && !isNativeSearchActive && hasMore && !rateLimited) {
      setTimeout(() => {
        flushPendingScans();
        if (getVisibleCount() < targetVisible && autoFetchCount < batchLimit) {
          scheduleAutoFetch(CONFIG.COOLDOWN_MS);
        }
      }, 160);
    }
  });

  window.addEventListener(EVT.REQ_START, (e) => {
    lastReqTs = Date.now();
    if (e?.detail?.isSearch) isNativeSearchActive = true;
    if (isTriggering) endTriggerWindow();
  });

  window.addEventListener(EVT.RATE_LIMIT, () => {
    rateLimited = true;
    requestInFlight = false;
    if (cooldownTimer) clearTimeout(cooldownTimer);
    if (timeoutTimer) clearTimeout(timeoutTimer);
    endTriggerWindow();
    renderControls();
    updateSpacer();
  });

  window.addEventListener(EVT.ALIVE, () => {
    window.dispatchEvent(new CustomEvent(EVT.READY));
  });

  // Handshake immediately after listener registration
  window.dispatchEvent(new CustomEvent(EVT.READY));

  const observer = new MutationObserver((mutations) => {
    let added = false;
    let removed = false;
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      if (m.target && isExcluded(m.target)) continue;
      if (m.removedNodes.length > 0) removed = true;
      for (let j = 0; j < m.addedNodes.length; j++) {
        const n = m.addedNodes[j];
        if (n.nodeType === 1 && !isExcluded(n)) {
          pendingRoots.add(n);
          added = true;
        }
      }
    }
    if (added || removed) scheduleScan(null, removed);
  });

  function boot() {
    if (!document.body) {
      setTimeout(boot, 80);
      return;
    }
    document.documentElement.setAttribute('data-bili-ext-filter', activeTab);
    observer.observe(document.body, { childList: true, subtree: true });
    scheduleScan(document.body, false);
    setTimeout(() => scheduleScan(document.body, false), 450);
    setTimeout(() => scheduleScan(document.body, false), 1400);
  }

  boot();
})();
