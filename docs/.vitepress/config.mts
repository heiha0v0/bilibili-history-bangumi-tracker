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
  description:
    '在 B站历史记录页无感分离普通视频、番剧动漫与影视综，自动记录番剧、国创、电影、电视剧、纪录片与综艺的每次完播时刻。',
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
        content:
          '纯本地运行、零数据上传的 B站历史记录四分类筛选与全类型影视番剧完播打卡浏览器扩展。'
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
      { text: '首页', link: '/' },
      { text: '安装说明', link: '/guide/install' },
      { text: '使用指南', link: '/guide/introduction' },
      { text: '完播规则', link: '/guide/rules' },
      { text: '常见问题', link: '/guide/qa' },
      { text: 'Edge 扩展商店', link: EDGE_STORE_URL }
    ],

    sidebar: {
      '/guide/': [
        {
          text: '快速上手',
          items: [
            { text: '安装说明', link: '/guide/install' },
            { text: '功能与使用指南', link: '/guide/introduction' }
          ]
        },
        {
          text: '核心机制',
          items: [
            { text: '完播判定与电影谢幕规则', link: '/guide/rules' },
            { text: '云端历史补录与数据备份', link: '/guide/backfill' }
          ]
        },
        {
          text: '帮助与合规',
          items: [
            { text: '常见问题', link: '/guide/qa' },
            { text: '隐私与安全声明', link: '/guide/privacy' }
          ]
        }
      ]
    },

    socialLinks: [{ icon: 'github', link: GITHUB_REPO_URL }],

    search: {
      provider: 'local',
      options: {
        translations: {
          button: {
            buttonText: '搜索文档',
            buttonAriaLabel: '搜索文档'
          },
          modal: {
            noResultsText: '未找到相关内容',
            resetButtonTitle: '清除搜索条件',
            footer: {
              selectText: '选择',
              navigateText: '切换',
              closeText: '关闭'
            }
          }
        }
      }
    },

    outline: {
      label: '本页目录',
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
    sidebarMenuLabel: '文档目录',
    darkModeSwitchLabel: '外观主题',
    lightModeSwitchTitle: '切换到浅色模式',
    darkModeSwitchTitle: '切换到深色模式',

    footer: {
      message:
        '纯原生 Manifest V3 · 100% 本地运行零上传 · 基于 MIT 协议开源',
      copyright: 'Copyright © 2026-present heiha0v0'
    }
  }
})
