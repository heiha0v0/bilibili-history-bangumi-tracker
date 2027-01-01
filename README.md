# B站历史分类与完播记录

> 一款纯原生 JavaScript（Manifest V3、零构建依赖、纯本地运行）的浏览器扩展：在 B站历史记录页无感分离普通视频、番剧动漫与影视综，并自动记录番剧、国创、电影、电视剧、纪录片与综艺正片的每次完播时刻。

- 🌐 **官方网站与文档**：[https://heiha0v0.github.io/bilibili-history-bangumi-tracker/](https://heiha0v0.github.io/bilibili-history-bangumi-tracker/)
- 🧩 **官方扩展商店**：[B站历史分类与完播记录 - Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/b%E7%AB%99%E5%8E%86%E5%8F%B2%E5%88%86%E7%B1%BB%E4%B8%8E%E5%AE%8C%E6%92%AD%E8%AE%B0%E5%BD%95/lflanbcpmnlkfoembkggodeohdnephkk)
- 📧 **问题反馈邮箱**：[jinxingshuo123@outlook.com](mailto:jinxingshuo123@outlook.com)

---

## 核心特性

- **B站历史记录无感四分类**：在原生 `综合 / 视频 / 直播 / 专栏` 下方无感融入「全部历史 / 普通视频 / 番剧动漫 / 影视综」，纯 CSS `< 1ms` 瞬切，第 0 帧屏蔽加载骨架屏，内置 1100ms 节流与 5 页熔断的防 412 风控保护。
- **六大 PGC 全类型完播打卡**：覆盖 **番剧、国创、电影、电视剧、纪录片、综艺** 正片，自动排除 PV / 预告 / 花絮，兼容倍速防拖拽、`<video>` 与 HEVC/AV1 软解 `<bwp-video>`。
- **电影跳过谢幕容差与分段续看**：针对电影与 ≥ 60 分钟长片提供独立片尾容差规则，提前关闭片尾演职员表也能准确打卡；支持 14 天分段续看有效时长记忆。
- **独立统计面板与云端历史补录**：支持时间线 / 作品聚合双视图、六大类型筛选、安全节流扫描云端历史一键补录过往观影记录，以及本地 JSON 合并 / 覆盖备份导入导出。

---

## 隐私与安全声明

- **100% 纯本地运行**：所有观看打卡记录、续看进度缓存和规则配置仅存储在你本机的 `chrome.storage.local` 中，不向任何第三方服务器上传数据。
- **最小权限原则**：
  - `storage` / `unlimitedStorage`：用于本地持久化打卡日志与设置。
  - `https://www.bilibili.com/*`、`https://api.bilibili.com/*`：仅用于历史页分类、播放页元数据识别，以及你主动点击「同步补录」时读取本人已登录的历史记录。

---

## 目录结构

```text
├── manifest.json                  # Manifest V3 清单配置
├── _locales/                      # 扩展多语言文案（zh_CN）
├── icons/                         # 16 / 48 / 128px 扩展图标
├── shared/constants.js            # 默认阈值、类型枚举、数据清洗工具
├── background/service_worker.js   # navigator.locks 并发写锁、API 代理、消息分发
├── content/
│   ├── history_interceptor.js     # 历史页 MAIN 世界 document_start 拦截与缓冲回放
│   ├── history_filter.js / .css   # 历史页纯 CSS 瞬切、骨架屏屏蔽与防 412 补拉
│   ├── bangumi_interceptor.js     # 播放页 MAIN 世界 season 拦截、SSR 读取与 player 桥接
│   └── bangumi_tracker.js         # 播放页双播放器监听、电影谢幕判定与分段续看
├── popup/                         # 工具栏快捷弹窗
├── stats/                         # 独立统计页（含云端补录、规则设置、JSON 导入导出）
└── docs/                          # VitePress 官方网站与文档源码（自动部署至 GitHub Pages）
```

## 免责声明

本项目为非官方第三方开源辅助工具，与哔哩哔哩（Bilibili）官方无任何关联，仅供个人学习与观影记录管理使用。

## License

[MIT](./LICENSE)
