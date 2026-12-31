(function () {
  'use strict';

  const { MSG_TYPES, getSeasonTypeLabel, normalizeCoverUrl } = window.BiliTrackerShared;

  const kpiTotal = document.getElementById('kpi-total');
  const kpiSeries = document.getElementById('kpi-series');
  const kpiMonth = document.getElementById('kpi-month');
  const recentList = document.getElementById('recent-list');
  const btnOpenStats = document.getElementById('btn-open-stats');
  const btnOpenHistory = document.getElementById('btn-open-history');

  function formatShortTime(ts) {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    return sameDay
      ? `${pad(d.getHours())}:${pad(d.getMinutes())}`
      : `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function render(logs) {
    const list = Array.isArray(logs) ? logs.slice() : [];
    list.sort((a, b) => (b.finished_at || 0) - (a.finished_at || 0));

    const now = new Date();
    const seasons = new Set();
    let monthCount = 0;

    list.forEach((item) => {
      if (item.season_id) seasons.add(item.season_id);
      const d = new Date(item.finished_at);
      if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) {
        monthCount++;
      }
    });

    kpiTotal.textContent = String(list.length);
    kpiSeries.textContent = String(seasons.size);
    kpiMonth.textContent = String(monthCount);

    recentList.innerHTML = '';
    if (list.length === 0) {
      const tip = document.createElement('div');
      tip.className = 'empty-tip';
      tip.textContent = '暂无完播记录，可打开统计页一键补录以前看过的历史~';
      recentList.appendChild(tip);
      return;
    }

    list.slice(0, 4).forEach((item) => {
      const a = document.createElement('a');
      a.className = 'recent-item';
      a.href = `https://www.bilibili.com/bangumi/play/ep${encodeURIComponent(item.ep_id)}`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';

      const img = document.createElement('img');
      img.className = 'recent-cover';
      img.referrerPolicy = 'no-referrer';
      img.alt = item.season_title || '';
      const cover = normalizeCoverUrl(item.cover);
      if (cover) img.src = cover;

      const info = document.createElement('div');
      info.className = 'recent-info';

      const seasonEl = document.createElement('div');
      seasonEl.className = 'recent-season';
      const mediaType = getSeasonTypeLabel(item.season_type, item.media_type);
      seasonEl.textContent = `[${mediaType}] ${item.season_title || '未知影视/番剧'}`;

      const epEl = document.createElement('div');
      epEl.className = 'recent-ep';
      epEl.textContent = item.ep_title || `ep${item.ep_id}`;

      info.appendChild(seasonEl);
      info.appendChild(epEl);

      const timeEl = document.createElement('div');
      timeEl.className = 'recent-time';
      timeEl.textContent = formatShortTime(item.finished_at);

      a.appendChild(img);
      a.appendChild(info);
      a.appendChild(timeEl);
      recentList.appendChild(a);
    });
  }

  chrome.runtime.sendMessage({ type: MSG_TYPES.GET_STATE }, (res) => {
    if (!chrome.runtime.lastError && res && res.ok) render(res.watch_logs);
  });

  btnOpenStats.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: MSG_TYPES.OPEN_STATS_PAGE });
    window.close();
  });

  btnOpenHistory.addEventListener('click', () => {
    chrome.tabs.create({ url: 'https://www.bilibili.com/history' });
    window.close();
  });
})();
