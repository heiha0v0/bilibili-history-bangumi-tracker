(function () {
  'use strict';

  const {
    DEFAULT_SETTINGS,
    MSG_TYPES,
    MEDIA_TYPE_OPTIONS,
    getSeasonTypeLabel,
    inferMediaTypeFromBadge,
    normalizeCoverUrl,
    sanitizeSettings
  } = window.BiliTrackerShared;

  const NON_MAIN_RE = /^(PV|CM|预告|花絮|先导|特报|宣传片|定档预告|终极预告|OP|ED|片头曲|片尾曲|幕后花絮)(\s|\d|：|:|-|$)/i;
  const SYNC_PAGE_DELAY_MS = 850;
  const DEDUP_WINDOW_MS = 600000; // 10 minutes proximity dedup for same ep_id

  // App state
  let watchLogs = [];
  let settings = Object.assign({}, DEFAULT_SETTINGS);
  let activeView = 'timeline'; // 'timeline' | 'series'
  let activeMediaType = 'all';
  let searchQuery = '';
  let seriesSort = 'recent';
  const expandedSeasons = new Set();
  let pendingImportPayload = null;

  // Backfill sync state
  let syncRunning = false;
  let syncCancelRequested = false;
  let syncCandidates = []; // [{ log, qualified, alreadyExists, reasonText, reasonKind, checked }]

  // DOM refs
  const statTotalLogs = document.getElementById('stat-total-logs');
  const statTotalSeasons = document.getElementById('stat-total-seasons');
  const statTotalEpisodes = document.getElementById('stat-total-episodes');
  const statMonthLogs = document.getElementById('stat-month-logs');
  const typeFilterBar = document.getElementById('type-filter-bar');
  const contentArea = document.getElementById('content-area');
  const searchInput = document.getElementById('search-input');
  const seriesSortSelect = document.getElementById('series-sort-select');
  const viewTabButtons = document.querySelectorAll('.view-tab');

  // Topbar Buttons
  const btnSyncHistory = document.getElementById('btn-sync-history');
  const btnExport = document.getElementById('btn-export');
  const btnImport = document.getElementById('btn-import');
  const btnSettings = document.getElementById('btn-settings');
  const btnClearAll = document.getElementById('btn-clear-all');
  const importFileInput = document.getElementById('import-file-input');

  // Sync Modal refs
  const syncModal = document.getElementById('sync-modal');
  const syncMaxPages = document.getElementById('sync-max-pages');
  const syncMovieCredits = document.getElementById('sync-movie-credits');
  const syncEpEd = document.getElementById('sync-ep-ed');
  const syncStatusText = document.getElementById('sync-status-text');
  const syncProgressTrack = document.getElementById('sync-progress-track');
  const syncProgressFill = document.getElementById('sync-progress-fill');
  const btnStartSync = document.getElementById('btn-start-sync');
  const btnStopSync = document.getElementById('btn-stop-sync');
  const syncPreviewToolbar = document.getElementById('sync-preview-toolbar');
  const syncPreviewSummary = document.getElementById('sync-preview-summary');
  const btnSyncSelectQualified = document.getElementById('btn-sync-select-qualified');
  const btnSyncSelectAll = document.getElementById('btn-sync-select-all');
  const btnSyncSelectNone = document.getElementById('btn-sync-select-none');
  const syncResultsList = document.getElementById('sync-results-list');
  const btnCommitSync = document.getElementById('btn-commit-sync');

  // Settings Modal refs
  const settingsModal = document.getElementById('settings-modal');
  const settingsForm = document.getElementById('settings-form');
  const inputWatchRatio = document.getElementById('input-watch-ratio');
  const labelWatchRatio = document.getElementById('label-watch-ratio');
  const inputProgressRatio = document.getElementById('input-progress-ratio');
  const labelProgressRatio = document.getElementById('label-progress-ratio');
  const inputRemainingSec = document.getElementById('input-remaining-sec');
  const labelRemainingSec = document.getElementById('label-remaining-sec');
  const inputMovieWatchRatio = document.getElementById('input-movie-watch-ratio');
  const labelMovieWatchRatio = document.getElementById('label-movie-watch-ratio');
  const inputMovieProgressRatio = document.getElementById('input-movie-progress-ratio');
  const labelMovieProgressRatio = document.getElementById('label-movie-progress-ratio');
  const inputMovieRemainingSec = document.getElementById('input-movie-remaining-sec');
  const labelMovieRemainingSec = document.getElementById('label-movie-remaining-sec');
  const inputIgnoreNonMain = document.getElementById('input-ignore-non-main');
  const btnResetSettings = document.getElementById('btn-reset-settings');

  // Import Modal refs
  const importModal = document.getElementById('import-modal');
  const importSummaryText = document.getElementById('import-summary-text');
  const importSettingsWrap = document.getElementById('import-settings-wrap');
  const importIncludeSettings = document.getElementById('import-include-settings');
  const btnConfirmImport = document.getElementById('btn-confirm-import');
  const toastContainer = document.getElementById('toast-container');

  // ---------------------------------------------------------------------------
  // Utilities
  // ---------------------------------------------------------------------------

  function sendMessage(msg) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          resolve(res || { ok: false });
        }
      });
    });
  }

  function showToast(text) {
    const el = document.createElement('div');
    el.className = 'toast-item';
    el.textContent = text;
    toastContainer.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3200);
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatDateKey(ts) {
    const d = new Date(ts);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function formatDateHeading(dateKey) {
    const now = new Date();
    const todayKey = formatDateKey(now.getTime());
    const yest = new Date(now.getTime() - 86400000);
    const yestKey = formatDateKey(yest.getTime());
    if (dateKey === todayKey) return `今天 (${dateKey})`;
    if (dateKey === yestKey) return `昨天 (${dateKey})`;
    return dateKey;
  }

  function formatFullTime(ts) {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '未知时间';
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  function formatClockTime(ts) {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  function formatRemainBrief(sec) {
    const s = Math.max(0, Math.round(sec));
    if (s >= 60) {
      const m = Math.floor(s / 60);
      const r = s % 60;
      return r > 0 ? `${m}分${r}秒` : `${m}分钟`;
    }
    return `${s}秒`;
  }

  function createCoverImage(coverUrl, className, altText) {
    const img = document.createElement('img');
    img.className = className;
    img.referrerPolicy = 'no-referrer';
    img.loading = 'lazy';
    img.alt = altText || '';
    const clean = normalizeCoverUrl(coverUrl);
    if (clean) {
      img.src = clean;
      img.addEventListener('error', () => {
        img.removeAttribute('src');
      });
    }
    return img;
  }

  function buildEpisodeOccurrenceMap(logs) {
    const asc = logs.slice().sort((a, b) => (a.finished_at || 0) - (b.finished_at || 0));
    const epCounter = new Map();
    const logOccurrence = new Map();
    asc.forEach((log) => {
      const count = (epCounter.get(log.ep_id) || 0) + 1;
      epCounter.set(log.ep_id, count);
      logOccurrence.set(log.log_id, count);
    });
    return logOccurrence;
  }

  function resolveLogMediaType(log) {
    return getSeasonTypeLabel(log && log.season_type, log && log.media_type);
  }

  function createMediaTypeBadge(mediaType) {
    const badge = document.createElement('span');
    badge.className = 'media-type-badge';
    badge.dataset.type = mediaType;
    badge.textContent = mediaType;
    return badge;
  }

  function getFilteredLogs() {
    const q = searchQuery.trim().toLowerCase();
    return watchLogs.filter((item) => {
      if (activeMediaType !== 'all' && resolveLogMediaType(item) !== activeMediaType) {
        return false;
      }
      if (!q) return true;
      const fields = [
        item.season_title,
        item.ep_title,
        item.ep_id,
        item.season_id,
        resolveLogMediaType(item)
      ];
      return fields.some((f) => String(f || '').toLowerCase().includes(q));
    });
  }

  function renderTypeFilterBar() {
    const counts = { all: watchLogs.length };
    MEDIA_TYPE_OPTIONS.forEach((t) => {
      counts[t] = 0;
    });
    watchLogs.forEach((item) => {
      const t = resolveLogMediaType(item);
      if (counts[t] !== undefined) counts[t]++;
    });

    typeFilterBar.innerHTML = '';
    const options = ['all'].concat(MEDIA_TYPE_OPTIONS);
    options.forEach((opt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = opt === activeMediaType ? 'type-chip is-active' : 'type-chip';

      const label = document.createElement('span');
      label.textContent = opt === 'all' ? '全部类型' : opt;
      const count = document.createElement('span');
      count.className = 'type-chip-count';
      count.textContent = String(counts[opt] || 0);

      btn.appendChild(label);
      btn.appendChild(count);
      btn.addEventListener('click', () => {
        if (activeMediaType === opt) return;
        activeMediaType = opt;
        renderAll();
      });
      typeFilterBar.appendChild(btn);
    });
  }

  // ---------------------------------------------------------------------------
  // Main Views Rendering
  // ---------------------------------------------------------------------------

  function renderKpis() {
    const now = new Date();
    const curY = now.getFullYear();
    const curM = now.getMonth();

    const seasonSet = new Set();
    const epSet = new Set();
    let monthCount = 0;

    watchLogs.forEach((item) => {
      if (item.season_id) seasonSet.add(item.season_id);
      if (item.ep_id) epSet.add(item.ep_id);
      const d = new Date(item.finished_at);
      if (d.getFullYear() === curY && d.getMonth() === curM) {
        monthCount++;
      }
    });

    statTotalLogs.textContent = String(watchLogs.length);
    statTotalSeasons.textContent = String(seasonSet.size);
    statTotalEpisodes.textContent = String(epSet.size);
    statMonthLogs.textContent = String(monthCount);
  }

  function renderEmptyState(title, subtitle) {
    contentArea.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'empty-state';
    const h3 = document.createElement('h3');
    h3.textContent = title;
    const p = document.createElement('p');
    p.textContent = subtitle;
    box.appendChild(h3);
    box.appendChild(p);
    contentArea.appendChild(box);
  }

  function renderTimelineView(filtered) {
    if (filtered.length === 0) {
      renderEmptyState(
        watchLogs.length === 0 ? '还没有完播打卡记录' : '没有找到匹配的打卡记录',
        watchLogs.length === 0
          ? '可点击右上角「同步 B站历史补录」一键导入以前看过的电影与番剧，或继续观看新片自动打卡。'
          : '试试切换类型筛选或更换搜索关键词。'
      );
      return;
    }

    const occurrenceMap = buildEpisodeOccurrenceMap(watchLogs);
    const desc = filtered.slice().sort((a, b) => (b.finished_at || 0) - (a.finished_at || 0));

    const groups = new Map();
    desc.forEach((log) => {
      const key = formatDateKey(log.finished_at);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(log);
    });

    contentArea.innerHTML = '';
    groups.forEach((items, dateKey) => {
      const section = document.createElement('section');
      section.className = 'date-section';

      const head = document.createElement('div');
      head.className = 'date-header';
      const title = document.createElement('h2');
      title.className = 'date-title';
      title.textContent = formatDateHeading(dateKey);
      const countBadge = document.createElement('span');
      countBadge.className = 'date-count';
      countBadge.textContent = `${items.length} 条`;
      head.appendChild(title);
      head.appendChild(countBadge);

      const listEl = document.createElement('div');
      listEl.className = 'timeline-list';

      items.forEach((log) => {
        const card = document.createElement('article');
        card.className = 'log-card';

        const img = createCoverImage(log.cover, 'cover-thumb', log.season_title);

        const main = document.createElement('div');
        main.className = 'log-main';

        const titleRow = document.createElement('div');
        titleRow.className = 'log-title-row';

        const mediaType = resolveLogMediaType(log);
        titleRow.appendChild(createMediaTypeBadge(mediaType));

        const link = document.createElement('a');
        link.className = 'log-season-link';
        link.href = `https://www.bilibili.com/bangumi/play/ep${encodeURIComponent(log.ep_id)}`;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = log.season_title || '未知影视/番剧';

        const nth = occurrenceMap.get(log.log_id) || 1;
        const nthPill = document.createElement('span');
        nthPill.className = nth > 1 ? 'watch-nth-pill is-rewatch' : 'watch-nth-pill';
        nthPill.textContent = nth > 1 ? `第 ${nth} 次重温` : '第 1 次完播';

        titleRow.appendChild(link);
        titleRow.appendChild(nthPill);

        const epEl = document.createElement('div');
        epEl.className = 'log-ep';
        epEl.textContent = log.ep_title || `ep${log.ep_id}`;

        const metaEl = document.createElement('div');
        metaEl.className = 'log-meta';
        metaEl.textContent = `完播时间：${formatClockTime(log.finished_at)} · ep${log.ep_id}`;

        main.appendChild(titleRow);
        main.appendChild(epEl);
        main.appendChild(metaEl);

        const actions = document.createElement('div');
        actions.className = 'log-actions';

        const playLink = document.createElement('a');
        playLink.className = 'icon-btn';
        playLink.href = `https://www.bilibili.com/bangumi/play/ep${encodeURIComponent(log.ep_id)}`;
        playLink.target = '_blank';
        playLink.rel = 'noopener noreferrer';
        playLink.textContent = '回看';

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'icon-btn is-delete';
        delBtn.textContent = '删除';
        delBtn.addEventListener('click', () => handleDeleteSingleLog(log));

        actions.appendChild(playLink);
        actions.appendChild(delBtn);

        card.appendChild(img);
        card.appendChild(main);
        card.appendChild(actions);
        listEl.appendChild(card);
      });

      section.appendChild(head);
      section.appendChild(listEl);
      contentArea.appendChild(section);
    });
  }

  function renderSeriesView(filtered) {
    if (filtered.length === 0) {
      renderEmptyState(
        watchLogs.length === 0 ? '还没有完播打卡记录' : '没有找到匹配的作品',
        watchLogs.length === 0
          ? '可点击右上角「同步 B站历史补录」一键导入以前看过的记录，或继续观看自动汇总。'
          : '试试切换类型或更换搜索关键词。'
      );
      return;
    }

    const seriesMap = new Map();
    filtered.forEach((log) => {
      const sid = log.season_id || `title_${log.season_title}`;
      let group = seriesMap.get(sid);
      if (!group) {
        group = {
          season_id: sid,
          season_title: log.season_title || '未知影视/番剧',
          media_type: resolveLogMediaType(log),
          cover: log.cover || '',
          totalWatches: 0,
          latestAt: 0,
          episodesMap: new Map()
        };
        seriesMap.set(sid, group);
      }

      group.totalWatches++;
      if ((log.finished_at || 0) >= group.latestAt) {
        group.latestAt = log.finished_at || 0;
        if (log.season_title) group.season_title = log.season_title;
        if (log.cover) group.cover = log.cover;
        group.media_type = resolveLogMediaType(log);
      }

      let epGroup = group.episodesMap.get(log.ep_id);
      if (!epGroup) {
        epGroup = {
          ep_id: log.ep_id,
          ep_title: log.ep_title || `ep${log.ep_id}`,
          logs: []
        };
        group.episodesMap.set(log.ep_id, epGroup);
      }
      epGroup.logs.push(log);
    });

    const seriesList = Array.from(seriesMap.values());
    if (seriesSort === 'count') {
      seriesList.sort((a, b) => b.totalWatches - a.totalWatches || b.latestAt - a.latestAt);
    } else if (seriesSort === 'title') {
      seriesList.sort((a, b) => a.season_title.localeCompare(b.season_title, 'zh-CN'));
    } else {
      seriesList.sort((a, b) => b.latestAt - a.latestAt);
    }

    contentArea.innerHTML = '';

    seriesList.forEach((series) => {
      const card = document.createElement('article');
      card.className = 'series-card';
      if (expandedSeasons.has(series.season_id)) {
        card.classList.add('is-expanded');
      }

      const summary = document.createElement('div');
      summary.className = 'series-summary';

      const img = createCoverImage(series.cover, 'series-cover', series.season_title);

      const info = document.createElement('div');
      info.className = 'series-info';

      const titleEl = document.createElement('div');
      titleEl.className = 'series-title';
      titleEl.style.display = 'flex';
      titleEl.style.alignItems = 'center';
      titleEl.style.gap = '7px';
      titleEl.style.flexWrap = 'wrap';
      titleEl.appendChild(createMediaTypeBadge(series.media_type));
      const titleSpan = document.createElement('span');
      titleSpan.textContent = series.season_title;
      titleEl.appendChild(titleSpan);

      const badges = document.createElement('div');
      badges.className = 'series-badges';

      const totalChip = document.createElement('span');
      totalChip.className = 'stat-chip is-pink';
      totalChip.textContent = `总刷剧 ${series.totalWatches} 次`;

      const epChip = document.createElement('span');
      epChip.className = 'stat-chip is-blue';
      epChip.textContent = `已看 ${series.episodesMap.size} 集`;

      badges.appendChild(totalChip);
      badges.appendChild(epChip);

      const lastTimeEl = document.createElement('div');
      lastTimeEl.className = 'series-last-time';
      lastTimeEl.textContent = `最近完播：${formatFullTime(series.latestAt)}`;

      info.appendChild(titleEl);
      info.appendChild(badges);
      info.appendChild(lastTimeEl);

      const right = document.createElement('div');
      right.className = 'series-right';

      const delSeriesBtn = document.createElement('button');
      delSeriesBtn.type = 'button';
      delSeriesBtn.className = 'icon-btn is-delete';
      delSeriesBtn.textContent = '删除整部';
      delSeriesBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        handleDeleteSeason(series);
      });

      const expandBadge = document.createElement('span');
      expandBadge.className = 'expand-indicator';
      expandBadge.textContent = card.classList.contains('is-expanded') ? '收起 ▲' : '明细 ▼';

      right.appendChild(delSeriesBtn);
      right.appendChild(expandBadge);

      summary.appendChild(img);
      summary.appendChild(info);
      summary.appendChild(right);

      summary.addEventListener('click', () => {
        const nowExpanded = card.classList.toggle('is-expanded');
        if (nowExpanded) expandedSeasons.add(series.season_id);
        else expandedSeasons.delete(series.season_id);
        expandBadge.textContent = nowExpanded ? '收起 ▲' : '明细 ▼';
      });

      const details = document.createElement('div');
      details.className = 'series-details';

      const epGroups = Array.from(series.episodesMap.values()).sort((a, b) => {
        const maxA = Math.max(...a.logs.map((x) => x.finished_at || 0));
        const maxB = Math.max(...b.logs.map((x) => x.finished_at || 0));
        return maxB - maxA;
      });

      epGroups.forEach((ep) => {
        ep.logs.sort((a, b) => (b.finished_at || 0) - (a.finished_at || 0));

        const epBox = document.createElement('div');
        epBox.className = 'ep-group';

        const epHead = document.createElement('div');
        epHead.className = 'ep-group-head';

        const epLink = document.createElement('a');
        epLink.className = 'ep-group-title';
        epLink.href = `https://www.bilibili.com/bangumi/play/ep${encodeURIComponent(ep.ep_id)}`;
        epLink.target = '_blank';
        epLink.rel = 'noopener noreferrer';
        epLink.textContent = ep.ep_title;

        const epCount = document.createElement('span');
        epCount.className = 'stat-chip is-pink';
        epCount.textContent = `${ep.logs.length} 次`;

        epHead.appendChild(epLink);
        epHead.appendChild(epCount);

        const timesWrap = document.createElement('div');
        timesWrap.className = 'ep-watch-times';

        ep.logs.forEach((log, idx) => {
          const pill = document.createElement('span');
          pill.className = 'time-pill';

          const label = document.createElement('span');
          const nth = ep.logs.length - idx;
          label.textContent = `第${nth}次 · ${formatFullTime(log.finished_at)}`;

          const delOne = document.createElement('button');
          delOne.type = 'button';
          delOne.className = 'time-pill-del';
          delOne.title = '删除此条记录';
          delOne.textContent = '×';
          delOne.addEventListener('click', () => handleDeleteSingleLog(log));

          pill.appendChild(label);
          pill.appendChild(delOne);
          timesWrap.appendChild(pill);
        });

        epBox.appendChild(epHead);
        epBox.appendChild(timesWrap);
        details.appendChild(epBox);
      });

      card.appendChild(summary);
      card.appendChild(details);
      contentArea.appendChild(card);
    });
  }

  function renderAll() {
    renderKpis();
    renderTypeFilterBar();
    const filtered = getFilteredLogs();
    seriesSortSelect.style.display = activeView === 'series' ? 'inline-block' : 'none';
    if (activeView === 'series') {
      renderSeriesView(filtered);
    } else {
      renderTimelineView(filtered);
    }
  }

  // ---------------------------------------------------------------------------
  // Bilibili Cloud History Backfill Sync (以前看过的自动补录 + 电影谢幕容差)
  // ---------------------------------------------------------------------------

  function isAlreadyInWatchLogs(epId, finishedAtMs, logId) {
    for (let i = 0; i < watchLogs.length; i++) {
      const ex = watchLogs[i];
      if (!ex) continue;
      if (ex.log_id === logId) return true;
      if (
        ex.ep_id === epId &&
        Math.abs((ex.finished_at || 0) - finishedAtMs) <= DEDUP_WINDOW_MS
      ) {
        return true;
      }
    }
    return false;
  }

  function evaluateHistoryPgcItem(raw, movieCreditsSec, epEdSec) {
    if (!raw || typeof raw !== 'object') return null;
    const hist = raw.history && typeof raw.history === 'object' ? raw.history : {};
    if (String(hist.business || '').toLowerCase() !== 'pgc') return null;

    const uri = String(raw.uri || '');
    const epMatch = uri.match(/\/ep(\d+)/i);
    const ssMatch = uri.match(/\/ss(\d+)/i);
    const epId =
      hist.epid && Number(hist.epid) > 0
        ? String(hist.epid)
        : epMatch
          ? epMatch[1]
          : '';
    if (!epId) return null;

    const seasonId =
      hist.oid && Number(hist.oid) > 0
        ? String(hist.oid)
        : ssMatch
          ? ssMatch[1]
          : `ep_${epId}`;

    const duration = Number(raw.duration || 0);
    const progress = Number(raw.progress || 0);
    const viewAtSec = Number(raw.view_at || 0);
    if (!viewAtSec) return null;

    const seasonTitle = String(raw.title || '未知影视/番剧').trim();
    const showTitle = String(raw.show_title || raw.long_title || '').trim();
    const badge = String(raw.badge || '').trim();

    if (
      settings.ignore_non_main_episodes &&
      (NON_MAIN_RE.test(showTitle) || /^(预告|PV|花絮|先导)$/.test(badge))
    ) {
      return null;
    }

    const { season_type, media_type } = inferMediaTypeFromBadge(badge, raw.tag_name, duration);
    const isMovieLike = season_type === 2 || duration >= 3600;
    const movieMinRatio =
      movieCreditsSec >= 900 ? 0.8 : movieCreditsSec >= 600 ? 0.82 : 0.85;
    const epMinRatio = epEdSec >= 240 ? 0.8 : epEdSec >= 150 ? 0.85 : 0.88;

    let qualified = false;
    let includeCandidate = false;
    let reasonText = '';
    let reasonKind = 'soft';

    if (progress === -1) {
      qualified = true;
      includeCandidate = true;
      reasonText = 'B站已看完';
      reasonKind = 'done';
    } else if (duration > 0 && progress > 0) {
      const ratio = Math.min(1, progress / duration);
      const pct = Math.round(ratio * 100);
      const remain = Math.max(0, duration - progress);

      if (isMovieLike) {
        const creditsCutoff = Math.max(movieCreditsSec, Math.round(duration * 0.12));
        if (ratio >= movieMinRatio || (remain <= creditsCutoff && ratio >= 0.65)) {
          qualified = true;
          includeCandidate = true;
          reasonText = `${pct}% · 剩${formatRemainBrief(remain)}（含谢幕容差）`;
          reasonKind = 'qualified';
        } else if (ratio >= 0.62) {
          includeCandidate = true;
          reasonText = `进度 ${pct}% · 剩${formatRemainBrief(remain)}（可手动勾选）`;
          reasonKind = 'soft';
        }
      } else if (duration >= 180) {
        if (ratio >= epMinRatio || (remain <= epEdSec && ratio >= 0.55)) {
          qualified = true;
          includeCandidate = true;
          reasonText = `${pct}% · 剩${formatRemainBrief(remain)}`;
          reasonKind = 'qualified';
        } else if (ratio >= 0.65) {
          includeCandidate = true;
          reasonText = `进度 ${pct}% · 剩${formatRemainBrief(remain)}（可手动勾选）`;
          reasonKind = 'soft';
        }
      } else if (ratio >= 0.85) {
        qualified = true;
        includeCandidate = true;
        reasonText = `短片 ${pct}%`;
        reasonKind = 'qualified';
      }
    }

    if (!includeCandidate) return null;

    const finishedAtMs = Math.round(viewAtSec * 1000);
    const logId = `hist_${viewAtSec}_ep${epId}`;
    const alreadyExists = isAlreadyInWatchLogs(epId, finishedAtMs, logId);

    return {
      log: {
        log_id: logId,
        season_id: seasonId,
        ep_id: epId,
        season_type,
        media_type,
        season_title: seasonTitle,
        ep_title: showTitle || (season_type === 2 ? '正片' : `ep${epId}`),
        cover: normalizeCoverUrl(raw.cover),
        finished_at: finishedAtMs
      },
      qualified,
      alreadyExists,
      reasonText: alreadyExists ? '已在打卡记录中' : reasonText,
      reasonKind: alreadyExists ? 'soft' : reasonKind,
      checked: qualified && !alreadyExists
    };
  }

  function updateSyncCommitButton() {
    let selectedCount = 0;
    let qualifiedNew = 0;
    for (let i = 0; i < syncCandidates.length; i++) {
      const c = syncCandidates[i];
      if (!c.alreadyExists && c.checked) selectedCount++;
      if (!c.alreadyExists && c.qualified) qualifiedNew++;
    }
    btnCommitSync.textContent = `补录选中项 (${selectedCount})`;
    btnCommitSync.disabled = syncRunning || selectedCount === 0;
    if (syncCandidates.length > 0) {
      syncPreviewToolbar.hidden = false;
      syncPreviewSummary.textContent = `共发现 ${syncCandidates.length} 条影视/番剧记录（其中 ${qualifiedNew} 条符合完播/谢幕容差条件）`;
    }
  }

  function renderSyncCandidates() {
    syncResultsList.innerHTML = '';
    if (syncCandidates.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sync-placeholder';
      empty.textContent = syncRunning
        ? '正在扫描历史记录中…'
        : '未在扫描范围内发现符合条件的番剧、电影、电视剧、纪录片或综艺记录。';
      syncResultsList.appendChild(empty);
      syncPreviewToolbar.hidden = true;
      updateSyncCommitButton();
      return;
    }

    const frag = document.createDocumentFragment();
    syncCandidates.forEach((cand) => {
      const label = document.createElement('label');
      label.className = cand.alreadyExists ? 'sync-item is-existing' : 'sync-item';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = cand.checked;
      cb.disabled = cand.alreadyExists;
      cb.addEventListener('change', () => {
        cand.checked = cb.checked;
        updateSyncCommitButton();
      });

      const img = createCoverImage(cand.log.cover, 'sync-item-cover', cand.log.season_title);

      const main = document.createElement('div');
      main.className = 'sync-item-main';

      const titleRow = document.createElement('div');
      titleRow.className = 'sync-item-title-row';
      titleRow.appendChild(createMediaTypeBadge(cand.log.media_type));
      const titleSpan = document.createElement('span');
      titleSpan.className = 'sync-item-title';
      titleSpan.textContent = cand.log.season_title;
      titleRow.appendChild(titleSpan);

      const sub = document.createElement('div');
      sub.className = 'sync-item-sub';
      sub.textContent = `${cand.log.ep_title} · ${formatFullTime(cand.log.finished_at)}`;

      main.appendChild(titleRow);
      main.appendChild(sub);

      const pill = document.createElement('span');
      pill.className =
        cand.reasonKind === 'done'
          ? 'sync-reason-pill is-done'
          : cand.reasonKind === 'qualified'
            ? 'sync-reason-pill'
            : 'sync-reason-pill is-soft';
      pill.textContent = cand.reasonText;

      label.appendChild(cb);
      label.appendChild(img);
      label.appendChild(main);
      label.appendChild(pill);
      frag.appendChild(label);
    });

    syncResultsList.appendChild(frag);
    updateSyncCommitButton();
  }

  async function runHistoryBackfillScan() {
    if (syncRunning) return;
    syncRunning = true;
    syncCancelRequested = false;
    syncCandidates = [];

    const maxPages = Number(syncMaxPages.value) || 30;
    const movieCreditsSec = Number(syncMovieCredits.value) || 600;
    const epEdSec = Number(syncEpEd.value) || 150;

    btnStartSync.disabled = true;
    btnStopSync.hidden = false;
    btnCommitSync.disabled = true;
    syncProgressTrack.hidden = false;
    syncProgressFill.style.width = '4%';
    renderSyncCandidates();

    let cursorMax = 0;
    let cursorViewAt = 0;
    let cursorBusiness = '';
    let scannedPages = 0;
    let scannedItems = 0;
    let stopReason = '';
    const seenCandidateIds = new Set();

    try {
      while (scannedPages < maxPages && !syncCancelRequested) {
        scannedPages++;
        syncStatusText.textContent = `正在扫描第 ${scannedPages} / ${maxPages} 页（已扫描 ${scannedItems} 条，发现 ${syncCandidates.length} 条影视/番剧）…`;

        const res = await sendMessage({
          type: MSG_TYPES.FETCH_HISTORY_PAGE,
          max: cursorMax,
          view_at: cursorViewAt,
          business: cursorBusiness,
          ps: 30
        });

        if (!res || !res.ok) {
          stopReason = res?.error || '扫描中断';
          break;
        }

        const data = res.data || {};
        const list = Array.isArray(data.list) ? data.list : [];
        const cursor = data.cursor || {};
        scannedItems += list.length;

        let foundNewInPage = false;
        for (let i = 0; i < list.length; i++) {
          const cand = evaluateHistoryPgcItem(list[i], movieCreditsSec, epEdSec);
          if (cand && !seenCandidateIds.has(cand.log.log_id)) {
            seenCandidateIds.add(cand.log.log_id);
            syncCandidates.push(cand);
            foundNewInPage = true;
          }
        }

        if (foundNewInPage) {
          renderSyncCandidates();
        }

        const pct = Math.min(100, Math.round((scannedPages / maxPages) * 100));
        syncProgressFill.style.width = `${pct}%`;

        const noMore =
          list.length === 0 ||
          (Number(cursor.max || 0) === 0 && Number(cursor.view_at || 0) === 0);
        if (noMore) {
          stopReason = '已扫描完所有云端历史记录';
          break;
        }

        cursorMax = Number(cursor.max || 0);
        cursorViewAt = Number(cursor.view_at || 0);
        cursorBusiness = String(cursor.business || '');

        if (scannedPages < maxPages && !syncCancelRequested) {
          await new Promise((r) => setTimeout(r, SYNC_PAGE_DELAY_MS));
        }
      }
    } finally {
      syncRunning = false;
      btnStartSync.disabled = false;
      btnStopSync.hidden = true;
      syncProgressFill.style.width = '100%';

      if (syncCancelRequested) {
        syncStatusText.textContent = `已手动停止：共扫描 ${scannedPages} 页（${scannedItems} 条），发现 ${syncCandidates.length} 条影视/番剧记录。`;
      } else if (stopReason) {
        syncStatusText.textContent = `${stopReason}：共扫描 ${scannedPages} 页（${scannedItems} 条），发现 ${syncCandidates.length} 条影视/番剧记录。`;
      } else {
        syncStatusText.textContent = `扫描完成：共扫描 ${scannedPages} 页（${scannedItems} 条），发现 ${syncCandidates.length} 条影视/番剧记录。`;
      }
      renderSyncCandidates();
    }
  }

  btnSyncHistory.addEventListener('click', () => {
    syncModal.hidden = false;
    updateSyncCommitButton();
  });

  btnStartSync.addEventListener('click', () => {
    runHistoryBackfillScan();
  });

  btnStopSync.addEventListener('click', () => {
    syncCancelRequested = true;
    btnStopSync.hidden = true;
  });

  btnSyncSelectQualified.addEventListener('click', () => {
    syncCandidates.forEach((c) => {
      if (!c.alreadyExists) c.checked = c.qualified;
    });
    renderSyncCandidates();
  });

  btnSyncSelectAll.addEventListener('click', () => {
    syncCandidates.forEach((c) => {
      if (!c.alreadyExists) c.checked = true;
    });
    renderSyncCandidates();
  });

  btnSyncSelectNone.addEventListener('click', () => {
    syncCandidates.forEach((c) => {
      c.checked = false;
    });
    renderSyncCandidates();
  });

  btnCommitSync.addEventListener('click', async () => {
    const selectedLogs = syncCandidates
      .filter((c) => !c.alreadyExists && c.checked)
      .map((c) => c.log);
    if (selectedLogs.length === 0) return;

    btnCommitSync.disabled = true;
    const res = await sendMessage({
      type: MSG_TYPES.IMPORT_DATA,
      mode: 'merge',
      importSettings: false,
      payload: {
        watch_logs: selectedLogs,
        _dedupWindowMs: DEDUP_WINDOW_MS
      }
    });

    if (res && res.ok) {
      await loadState();
      syncModal.hidden = true;
      showToast(`补录成功：新增 ${res.added} 条影视/番剧打卡记录`);
    } else {
      btnCommitSync.disabled = false;
      showToast('补录失败：' + (res?.error || '未知错误'));
    }
  });

  // ---------------------------------------------------------------------------
  // Delete / Clear / Settings / Import & Export
  // ---------------------------------------------------------------------------

  async function handleDeleteSingleLog(log) {
    const ok = window.confirm(
      `确定删除这条打卡记录吗？\n${log.season_title} · ${log.ep_title}\n${formatFullTime(log.finished_at)}`
    );
    if (!ok) return;
    const res = await sendMessage({ type: MSG_TYPES.DELETE_WATCH_LOG, log_id: log.log_id });
    if (res.ok) {
      await loadState();
      showToast('已删除该条打卡记录');
    } else {
      showToast('删除失败：' + (res.error || '未知错误'));
    }
  }

  async function handleDeleteSeason(series) {
    const ok = window.confirm(
      `确定删除《${series.season_title}》的全部 ${series.totalWatches} 条打卡记录吗？此操作不可撤销。`
    );
    if (!ok) return;
    const res = await sendMessage({ type: MSG_TYPES.DELETE_SEASON_LOGS, season_id: series.season_id });
    if (res.ok) {
      expandedSeasons.delete(series.season_id);
      await loadState();
      showToast(`已删除《${series.season_title}》的全部记录`);
    } else {
      showToast('删除失败：' + (res.error || '未知错误'));
    }
  }

  btnClearAll.addEventListener('click', async () => {
    if (watchLogs.length === 0) {
      showToast('当前没有可清空的记录');
      return;
    }
    const ok = window.confirm(
      `确定清空全部 ${watchLogs.length} 条打卡记录吗？建议先点击右上角「导出」备份。`
    );
    if (!ok) return;
    const res = await sendMessage({ type: MSG_TYPES.CLEAR_ALL_LOGS });
    if (res.ok) {
      await loadState();
      showToast('已清空全部打卡记录');
    }
  });

  function formatMovieSecUnit(sec) {
    const s = Number(sec) || 0;
    const mins = (s / 60).toFixed(s % 60 === 0 ? 0 : 1);
    return `秒（${mins} 分钟）`;
  }

  function populateSettingsForm(cfg) {
    const clean = sanitizeSettings(cfg);
    const watchPct = Math.round(clean.min_watch_ratio * 100);
    const progPct = Math.round(clean.min_progress_ratio * 100);
    const movieWatchPct = Math.round(clean.movie_min_watch_ratio * 100);
    const movieProgPct = Math.round(clean.movie_min_progress_ratio * 100);

    inputWatchRatio.value = String(watchPct);
    labelWatchRatio.textContent = `${watchPct}%`;
    inputProgressRatio.value = String(progPct);
    labelProgressRatio.textContent = `${progPct}%`;
    inputRemainingSec.value = String(clean.max_remaining_seconds);
    labelRemainingSec.textContent = '秒';

    inputMovieWatchRatio.value = String(movieWatchPct);
    labelMovieWatchRatio.textContent = `${movieWatchPct}%`;
    inputMovieProgressRatio.value = String(movieProgPct);
    labelMovieProgressRatio.textContent = `${movieProgPct}%`;
    inputMovieRemainingSec.value = String(clean.movie_max_remaining_seconds);
    labelMovieRemainingSec.textContent = formatMovieSecUnit(clean.movie_max_remaining_seconds);

    inputIgnoreNonMain.checked = Boolean(clean.ignore_non_main_episodes);
  }

  inputWatchRatio.addEventListener('input', () => {
    labelWatchRatio.textContent = `${inputWatchRatio.value}%`;
  });
  inputProgressRatio.addEventListener('input', () => {
    labelProgressRatio.textContent = `${inputProgressRatio.value}%`;
  });
  inputMovieWatchRatio.addEventListener('input', () => {
    labelMovieWatchRatio.textContent = `${inputMovieWatchRatio.value}%`;
  });
  inputMovieProgressRatio.addEventListener('input', () => {
    labelMovieProgressRatio.textContent = `${inputMovieProgressRatio.value}%`;
  });
  inputMovieRemainingSec.addEventListener('input', () => {
    labelMovieRemainingSec.textContent = formatMovieSecUnit(inputMovieRemainingSec.value);
  });

  btnSettings.addEventListener('click', () => {
    populateSettingsForm(settings);
    settingsModal.hidden = false;
  });

  btnResetSettings.addEventListener('click', () => {
    populateSettingsForm(DEFAULT_SETTINGS);
  });

  settingsForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const next = {
      min_watch_ratio: Number(inputWatchRatio.value) / 100,
      min_progress_ratio: Number(inputProgressRatio.value) / 100,
      max_remaining_seconds: Number(inputRemainingSec.value),
      movie_min_watch_ratio: Number(inputMovieWatchRatio.value) / 100,
      movie_min_progress_ratio: Number(inputMovieProgressRatio.value) / 100,
      movie_max_remaining_seconds: Number(inputMovieRemainingSec.value),
      ignore_non_main_episodes: inputIgnoreNonMain.checked
    };
    const res = await sendMessage({ type: MSG_TYPES.UPDATE_SETTINGS, settings: next });
    if (res.ok) {
      settings = res.settings;
      settingsModal.hidden = true;
      showToast('完播判定规则已保存并立即生效');
    } else {
      showToast('保存失败：' + (res.error || '未知错误'));
    }
  });

  // Export JSON
  btnExport.addEventListener('click', () => {
    const now = new Date();
    const stamp = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
    const backup = {
      exported_at: now.toISOString(),
      version: '2.0.0',
      settings,
      watch_logs: watchLogs
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bilibili-bangumi-tracker-backup-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`已导出 ${watchLogs.length} 条打卡记录`);
  });

  // Import JSON
  btnImport.addEventListener('click', () => {
    importFileInput.value = '';
    importFileInput.click();
  });

  importFileInput.addEventListener('change', () => {
    const file = importFileInput.files && importFileInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        const list = Array.isArray(parsed?.watch_logs)
          ? parsed.watch_logs
          : Array.isArray(parsed)
            ? parsed
            : null;
        if (!list) {
          showToast('导入失败：JSON 文件中缺少 watch_logs 数组');
          return;
        }
        pendingImportPayload = parsed;
        importSummaryText.textContent = `已解析文件「${file.name}」，包含 ${list.length} 条原始打卡记录。请选择导入方式：`;
        const hasSettings = Boolean(parsed && !Array.isArray(parsed) && parsed.settings);
        importSettingsWrap.style.display = hasSettings ? 'inline-flex' : 'none';
        importIncludeSettings.checked = hasSettings;
        importModal.hidden = false;
      } catch (err) {
        showToast('JSON 解析失败，请检查文件格式');
      }
    };
    reader.readAsText(file, 'utf-8');
  });

  btnConfirmImport.addEventListener('click', async () => {
    if (!pendingImportPayload) return;
    const modeInput = document.querySelector('input[name="import-mode"]:checked');
    const mode = modeInput ? modeInput.value : 'merge';
    if (mode === 'overwrite' && watchLogs.length > 0) {
      const confirmed = window.confirm('覆盖导入将清空现有全部打卡记录，确定继续吗？');
      if (!confirmed) return;
    }

    const res = await sendMessage({
      type: MSG_TYPES.IMPORT_DATA,
      mode,
      payload: pendingImportPayload,
      importSettings: importIncludeSettings.checked
    });

    importModal.hidden = true;
    pendingImportPayload = null;

    if (res.ok) {
      await loadState();
      showToast(
        mode === 'overwrite'
          ? `覆盖导入成功，当前共 ${res.total} 条记录`
          : `合并导入成功：新增 ${res.added} 条，跳过重复 ${res.skipped} 条`
      );
    } else {
      showToast('导入失败：' + (res.error || '未知错误'));
    }
  });

  // Modal close handlers
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-close');
      if (id === 'sync-modal' && syncRunning) {
        syncCancelRequested = true;
      }
      const modal = document.getElementById(id);
      if (modal) modal.hidden = true;
    });
  });

  [settingsModal, importModal, syncModal].forEach((modal) => {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        if (modal === syncModal && syncRunning) syncCancelRequested = true;
        modal.hidden = true;
      }
    });
  });

  viewTabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const view = btn.dataset.view;
      if (view === activeView) return;
      activeView = view;
      viewTabButtons.forEach((b) => {
        const active = b.dataset.view === activeView;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      renderAll();
    });
  });

  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value;
    renderAll();
  });

  seriesSortSelect.addEventListener('change', () => {
    seriesSort = seriesSortSelect.value;
    renderAll();
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes.watch_logs || changes.settings) {
      loadState();
    }
  });

  async function loadState() {
    const res = await sendMessage({ type: MSG_TYPES.GET_STATE });
    if (res && res.ok) {
      watchLogs = Array.isArray(res.watch_logs) ? res.watch_logs : [];
      settings = sanitizeSettings(res.settings);
      renderAll();
    }
  }

  loadState();
})();
