/**
 * Shared constants, data schemas, and pure helpers for Background, Popup, and Stats pages.
 * Zero external dependencies — directly loadable in Chrome/Edge Manifest V3.
 */
(function (global) {
  'use strict';

  const DEFAULT_SETTINGS = Object.freeze({
    // Regular series (番剧 / 国创 / 电视剧 / 纪录片 / 综艺)
    min_watch_ratio: 0.8,
    min_progress_ratio: 0.9,
    max_remaining_seconds: 120,
    // Movies & long features (电影 或总时长 >= 60 分钟，兼容 5~15 分钟片尾谢幕不看)
    movie_min_watch_ratio: 0.78,
    movie_min_progress_ratio: 0.85,
    movie_max_remaining_seconds: 600,
    ignore_non_main_episodes: true
  });

  const STORAGE_KEYS = Object.freeze({
    SETTINGS: 'settings',
    WATCH_LOGS: 'watch_logs',
    PROGRESS_CACHE: 'watch_progress_cache'
  });

  const MSG_TYPES = Object.freeze({
    RECORD_WATCH_LOG: 'RECORD_WATCH_LOG',
    GET_STATE: 'GET_STATE',
    UPDATE_SETTINGS: 'UPDATE_SETTINGS',
    DELETE_WATCH_LOG: 'DELETE_WATCH_LOG',
    DELETE_SEASON_LOGS: 'DELETE_SEASON_LOGS',
    CLEAR_ALL_LOGS: 'CLEAR_ALL_LOGS',
    IMPORT_DATA: 'IMPORT_DATA',
    OPEN_STATS_PAGE: 'OPEN_STATS_PAGE',
    FETCH_SEASON_FALLBACK: 'FETCH_SEASON_FALLBACK',
    FETCH_HISTORY_PAGE: 'FETCH_HISTORY_PAGE'
  });

  // Bilibili official PGC season_type codes
  const SEASON_TYPE_MAP = Object.freeze({
    1: '番剧',
    2: '电影',
    3: '纪录片',
    4: '国创',
    5: '电视剧',
    7: '综艺'
  });

  const MEDIA_TYPE_OPTIONS = Object.freeze([
    '番剧',
    '国创',
    '电影',
    '电视剧',
    '纪录片',
    '综艺'
  ]);

  function clampNumber(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function normalizeCoverUrl(url) {
    if (!url || typeof url !== 'string') return '';
    const trimmed = url.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('//')) return 'https:' + trimmed;
    if (trimmed.startsWith('http://')) return 'https://' + trimmed.slice(7);
    return trimmed;
  }

  function getSeasonTypeLabel(seasonType, explicitLabel) {
    if (explicitLabel && typeof explicitLabel === 'string') {
      const cleaned = explicitLabel.trim();
      if (MEDIA_TYPE_OPTIONS.includes(cleaned)) return cleaned;
    }
    const code = Number(seasonType);
    return SEASON_TYPE_MAP[code] || '番剧';
  }

  function inferMediaTypeFromBadge(badge, tagName, durationSec) {
    const b = String(badge || '').trim();
    const t = String(tagName || '').trim();
    if (/电影/.test(b) || /电影/.test(t)) return { season_type: 2, media_type: '电影' };
    if (/纪录片|纪录/.test(b) || /纪录片/.test(t)) return { season_type: 3, media_type: '纪录片' };
    if (/综艺/.test(b) || /综艺/.test(t)) return { season_type: 7, media_type: '综艺' };
    if (/电视剧|剧集|英美剧|韩剧|日剧|港台剧|泰剧|网剧|短剧|影视/.test(b) || /电视剧|剧集/.test(t)) {
      return { season_type: 5, media_type: '电视剧' };
    }
    if (/国创|国漫/.test(b) || /国创/.test(t)) return { season_type: 4, media_type: '国创' };
    if (/番剧|动画|动漫/.test(b) || /番剧|动画/.test(t)) return { season_type: 1, media_type: '番剧' };
    if (Number(durationSec) >= 3600) return { season_type: 2, media_type: '电影' };
    return { season_type: 1, media_type: '番剧' };
  }

  function sanitizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      min_watch_ratio: clampNumber(src.min_watch_ratio, 0.1, 1.0, DEFAULT_SETTINGS.min_watch_ratio),
      min_progress_ratio: clampNumber(src.min_progress_ratio, 0.5, 1.0, DEFAULT_SETTINGS.min_progress_ratio),
      max_remaining_seconds: Math.round(
        clampNumber(src.max_remaining_seconds, 0, 600, DEFAULT_SETTINGS.max_remaining_seconds)
      ),
      movie_min_watch_ratio: clampNumber(
        src.movie_min_watch_ratio,
        0.1,
        1.0,
        DEFAULT_SETTINGS.movie_min_watch_ratio
      ),
      movie_min_progress_ratio: clampNumber(
        src.movie_min_progress_ratio,
        0.5,
        1.0,
        DEFAULT_SETTINGS.movie_min_progress_ratio
      ),
      movie_max_remaining_seconds: Math.round(
        clampNumber(src.movie_max_remaining_seconds, 0, 1800, DEFAULT_SETTINGS.movie_max_remaining_seconds)
      ),
      ignore_non_main_episodes:
        typeof src.ignore_non_main_episodes === 'boolean'
          ? src.ignore_non_main_episodes
          : DEFAULT_SETTINGS.ignore_non_main_episodes
    };
  }

  function sanitizeWatchLog(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const epId = String(raw.ep_id || '').trim();
    const seasonId = String(raw.season_id || '').trim();
    const finishedAt = Number(raw.finished_at);
    if (!epId || !Number.isFinite(finishedAt) || finishedAt <= 0) return null;

    const logId =
      typeof raw.log_id === 'string' && raw.log_id.trim()
        ? raw.log_id.trim()
        : `${Math.round(finishedAt)}_ep${epId}`;

    const seasonTypeNum = Number(raw.season_type);
    const seasonType = SEASON_TYPE_MAP[seasonTypeNum] ? seasonTypeNum : 0;
    const mediaType = getSeasonTypeLabel(seasonType, raw.media_type);

    return {
      log_id: logId,
      season_id: seasonId || `ep_${epId}`,
      ep_id: epId,
      season_type: seasonType,
      media_type: mediaType,
      season_title: String(raw.season_title || '未知影视/番剧').trim(),
      ep_title: String(raw.ep_title || (seasonType === 2 ? '正片' : `ep${epId}`)).trim(),
      cover: normalizeCoverUrl(raw.cover),
      finished_at: Math.round(finishedAt)
    };
  }

  global.BiliTrackerShared = Object.freeze({
    DEFAULT_SETTINGS,
    STORAGE_KEYS,
    MSG_TYPES,
    SEASON_TYPE_MAP,
    MEDIA_TYPE_OPTIONS,
    normalizeCoverUrl,
    getSeasonTypeLabel,
    inferMediaTypeFromBadge,
    sanitizeSettings,
    sanitizeWatchLog
  });
})(typeof self !== 'undefined' ? self : window);
