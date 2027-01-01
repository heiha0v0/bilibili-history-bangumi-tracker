---
layout: home
sidebar: false

title: B站历史分类与完播记录
titleTemplate: 让 B站历史记录更清爽，精准记录每一次追番与观影完播

hero:
  name: B站历史分类与完播记录
  text: 无感分类 · 精准打卡
  tagline: 在 B站历史记录页毫秒级分离普通视频、番剧动漫与影视综，自动记录番剧、电影、纪录片与综艺的每次完播时刻。
  image:
    src: /logo.png
    alt: B站历史分类与完播记录
  actions:
    - theme: brand
      text: 前往 Edge 扩展商店安装 →
      link: https://microsoftedge.microsoft.com/addons/detail/b%E7%AB%99%E5%8E%86%E5%8F%B2%E5%88%86%E7%B1%BB%E4%B8%8E%E5%AE%8C%E6%92%AD%E8%AE%B0%E5%BD%95/lflanbcpmnlkfoembkggodeohdnephkk
    - theme: alt
      text: 安装说明
      link: /guide/install
    - theme: alt
      text: 使用指南
      link: /guide/introduction

features:
  - icon: 🗂️
    title: 历史记录原生四分类
    details: 贴合 B站历史页原生视觉，无感注入「全部历史 / 普通视频 / 番剧动漫 / 影视综」筛选栏，纯 CSS 毫秒级瞬切，零闪白、自动屏蔽加载骨架屏。
  - icon: 🛡️
    title: 防 412 风控节流保护
    details: 筛选后不足一屏时以 1100ms 温和节流自动补拉，连续 5 页自动熔断并提供手动「继续查找更多」，完美兼容 B站原生搜索与深浅色模式。
  - icon: 🎬
    title: 六大 PGC 全类型自动打卡
    details: 覆盖番剧、国创、电影、电视剧、纪录片与综艺正片，自动排除 PV / 预告 / 花絮；同时兼容原生播放与 HEVC/AV1 软解播放器。
  - icon: 🎞️
    title: 电影跳过谢幕智能判定
    details: 专为电影与长片（≥ 60 分钟）打造片尾容差规则，提前关闭 5～15 分钟演职员表也能准确完播打卡；支持 14 天分段续看时长记忆。
  - icon: ☁️
    title: 一键补录过往观影记录
    details: 内置「同步 B站历史补录」工具，安全节流扫描已登录账号云端历史，提前关闭谢幕未标「已看完」的电影也能精准识别，勾选后一键入库。
  - icon: 🔒
    title: 100% 纯本地运行零上传
    details: 纯原生 Manifest V3 编写、零第三方服务器与数据上报；所有打卡日志与规则配置仅保存在本机浏览器中，支持 JSON 合并/覆盖备份恢复。
---

<script setup>
import { withBase } from 'vitepress'

const edgeStoreUrl =
  'https://microsoftedge.microsoft.com/addons/detail/b%E7%AB%99%E5%8E%86%E5%8F%B2%E5%88%86%E7%B1%BB%E4%B8%8E%E5%AE%8C%E6%92%AD%E8%AE%B0%E5%BD%95/lflanbcpmnlkfoembkggodeohdnephkk'

const showcases = [
  {
    img: withBase('/images/history-filter.png'),
    title: '历史记录页无感四分类',
    desc: '自然融入 B站历史页时间线，纯 CSS 毫秒级切换「普通视频 / 番剧动漫 / 影视综」，自动隐藏空日期分组。'
  },
  {
    img: withBase('/images/history-guard.png'),
    title: '温和节流补拉与防风控熔断',
    desc: '筛选结果不足一屏时按 1100ms 间隔自动向后查找，满 5 页安全暂停并支持一键继续，杜绝触发 412 限流。'
  },
  {
    img: withBase('/images/stats-timeline.png'),
    title: '完播打卡 · 时间线视图',
    desc: '按日期分组精确回溯每一集完播时刻，支持六大类型筛选、关键词搜索与一键直达原片回看。'
  },
  {
    img: withBase('/images/stats-series.png'),
    title: '完播打卡 · 作品聚合视图',
    desc: '按作品自动归并全部已看集数与二刷次数，一键展开分集明细，追番刷剧进度一目了然。'
  },
  {
    img: withBase('/images/backfill-config.png'),
    title: '灵活定制片尾容差与扫描范围',
    desc: '可按需配置扫描页数与电影/剧集片尾容差，解决电影未看演职员表导致未标记「已看完」的痛点。'
  },
  {
    img: withBase('/images/backfill-scan.png'),
    title: '云端历史可视化扫描与补录',
    desc: '实时展示扫描进度与达标标签，支持全选达标项或逐条核对微调后批量写入本地打卡库。'
  }
]
</script>

<div class="home-showcase">
  <h2>界面与核心场景一览</h2>
  <p class="showcase-subtitle">贴近 B站原生体验的细节打磨，安装即用，无需繁琐配置</p>
  <div class="showcase-grid">
    <div v-for="item in showcases" :key="item.title" class="showcase-card">
      <img :src="item.img" :alt="item.title" loading="lazy" />
      <h3>{{ item.title }}</h3>
      <p>{{ item.desc }}</p>
    </div>
  </div>
</div>

<div class="home-cta-banner">
  <h2>立即开始整理你的 B站追番与观影足迹</h2>
  <p>免费开源 · 通过微软 Edge 扩展商店一键安装并自动获取后续更新</p>
  <div class="home-cta-actions">
    <a class="home-cta-btn primary" :href="edgeStoreUrl" target="_blank" rel="noopener noreferrer">
      前往 Microsoft Edge Add-ons 安装
    </a>
    <a class="home-cta-btn secondary" :href="withBase('/guide/introduction')">
      查看完整使用指南
    </a>
  </div>
</div>
