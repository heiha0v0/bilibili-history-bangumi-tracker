import { defineConfig } from 'vitepress'

const EDGE_STORE_URL =
  'https://microsoftedge.microsoft.com/addons/detail/b%E7%AB%99%E5%8E%86%E5%8F%B2%E5%88%86%E7%B1%BB%E4%B8%8E%E5%AE%8C%E6%92%AD%E8%AE%B0%E5%BD%95/lflanbcpmnlkfoembkggodeohdnephkk'
const GITHUB_REPO_URL =
  'https://github.com/heiha0v0/bilibili-history-bangumi-tracker'
const SITE_BASE = '/bilibili-history-bangumi-tracker/'

export default defineConfig({
  base: SITE_BASE,
  lang: 'zh-CN',
  title: 'B站历史分类与完播记录',
  description: '在 B站历史记录页分类筛选普通视频、番剧与影视，自动记录每次完播时间。',
  lastUpdated: true,
  cleanUrls: true,

  head: [
    ['link', { rel: 'icon', type: 'image/png', href: `${SITE_BASE}logo.png` }],
    ['meta', { name: 'referrer', content: 'no-referrer' }],
    ['meta', { name: 'theme-color', content: '#fb7299' }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:title', content: 'B站历史分类与完播记录' }],
    [
      'meta',
      {
        property: 'og:description',
        content: '把 B站历史记录里的视频、番剧和影视分开看，自动记录每次完播时间。'
      }
    ],
    [
      'meta',
      {
        property: 'og:image',
        content: `https://heiha0v0.github.io${SITE_BASE}banner.png`
      }
    ]
  ],

  themeConfig: {
    logo: '/logo.png',
    siteTitle: 'B站历史分类与完播记录',

    nav: [
      { text: '安装说明', link: '/guide/install' },
      { text: '使用指南', link: '/guide/introduction' },
      { text: '常见问题', link: '/guide/qa' },
      { text: 'Edge 商店', link: EDGE_STORE_URL }
    ],

    sidebar: {
      '/guide/': [
        {
          items: [
            { text: '安装说明', link: '/guide/install' },
            { text: '使用指南', link: '/guide/introduction' },
            { text: '常见问题', link: '/guide/qa' }
          ]
        }
      ]
    },

    socialLinks: [{ icon: 'github', link: GITHUB_REPO_URL }],

    outline: {
      label: '目录',
      level: [2, 3]
    },

    docFooter: {
      prev: '上一页',
      next: '下一页'
    },

    lastUpdated: {
      text: '上次更新'
    },

    returnToTopLabel: '回到顶部',
    sidebarMenuLabel: '菜单',
    darkModeSwitchLabel: '外观',
    lightModeSwitchTitle: '切换到浅色模式',
    darkModeSwitchTitle: '切换到深色模式',

    footer: {
      message:
        '纯本地运行，不上传任何数据 · <a href="https://github.com/heiha0v0/bilibili-history-bangumi-tracker" target="_blank" rel="noopener">为我打星 ⭐</a> · 问题反馈：<a href="mailto:jinxingshuo123@outlook.com">jinxingshuo123@outlook.com</a>',
      copyright: 'Copyright © 2026-present heiha0v0'
    }
  }
})
