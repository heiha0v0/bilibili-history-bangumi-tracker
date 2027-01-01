---
layout: home
sidebar: false

title: B站历史分类与完播记录
titleTemplate: 历史分类 · 追番打卡

hero:
  name: B站历史分类与完播记录
  text: 历史分类 · 追番打卡
  tagline: 把 B站历史记录里的普通视频、番剧和影视分开看，自动记下每部番剧和电影的看完时间。
  image:
    src: /logo.png
    alt: B站历史分类与完播记录
  actions:
    - theme: brand
      text: 前往 Edge 商店安装 →
      link: https://microsoftedge.microsoft.com/addons/detail/b%E7%AB%99%E5%8E%86%E5%8F%B2%E5%88%86%E7%B1%BB%E4%B8%8E%E5%AE%8C%E6%92%AD%E8%AE%B0%E5%BD%95/lflanbcpmnlkfoembkggodeohdnephkk
    - theme: alt
      text: 安装说明
      link: /guide/install
    - theme: alt
      text: 使用指南
      link: /guide/introduction
    - theme: alt
      text: ⭐ 为我打星
      link: https://github.com/heiha0v0/bilibili-history-bangumi-tracker

features:
  - icon: 🗂️
    title: 历史记录分类看
    details: 在 B站历史页直接筛选「普通视频」「番剧动漫」「影视综」，想找之前看过的剧不用再翻半天。
  - icon: 🎬
    title: 看完自动打卡
    details: 支持番剧、国创、电影、电视剧、纪录片和综艺，自动记下看完时间；电影提前关掉片尾字幕也能算看完。
  - icon: ☁️
    title: 补录以前看过的剧
    details: 支持一键从 B站历史导入之前看过的影视和番剧；所有记录只存在本地浏览器，不上传任何数据。
---

<script setup>
import { withBase } from 'vitepress'

const showcases = [
  {
    img: withBase('/images/history-filter.png'),
    title: '历史页一键分类',
    desc: '普通视频、番剧动漫、影视综秒切换，界面贴合 B站原生风格。'
  },
  {
    img: withBase('/images/stats-timeline.png'),
    title: '按时间回看打卡记录',
    desc: '清晰记录每一集、每一部电影的看完日期，点一下就能直达原片。'
  },
  {
    img: withBase('/images/stats-series.png'),
    title: '按作品汇总追剧进度',
    desc: '自动合并同一部剧的已看集数和二刷次数，点开就能看分集明细。'
  },
  {
    img: withBase('/images/backfill-scan.png'),
    title: '一键补录历史记录',
    desc: '自动识别之前看过的番剧和电影，勾选确认后直接导入本地统计。'
  }
]
</script>

<div class="home-showcase">
  <h2>效果预览</h2>
  <div class="showcase-grid">
    <div v-for="item in showcases" :key="item.title" class="showcase-card">
      <img :src="item.img" :alt="item.title" loading="lazy" />
      <h3>{{ item.title }}</h3>
      <p>{{ item.desc }}</p>
    </div>
  </div>
</div>

<div class="home-support">
  <div class="support-item">
    <span>⭐ 觉得好用？欢迎在</span>
    <a href="https://github.com/heiha0v0/bilibili-history-bangumi-tracker" target="_blank" rel="noopener noreferrer">GitHub 点个 Star</a>
    <span>或前往</span>
    <a href="https://microsoftedge.microsoft.com/addons/detail/b%E7%AB%99%E5%8E%86%E5%8F%B2%E5%88%86%E7%B1%BB%E4%B8%8E%E5%AE%8C%E6%92%AD%E8%AE%B0%E5%BD%95/lflanbcpmnlkfoembkggodeohdnephkk" target="_blank" rel="noopener noreferrer">Edge 商店打五星好评</a>
  </div>
  <div class="support-item">
    <span>📧 问题反馈邮箱：</span>
    <a href="mailto:jinxingshuo123@outlook.com">jinxingshuo123@outlook.com</a>
  </div>
</div>
