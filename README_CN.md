# substack-mcp

**零 API Key、零无头浏览器、纯 HTTP 驱动的 Substack 专栏文章、付费畅销榜、全站搜索与作者档案 CLI、ESM SDK 与本地 Stdio MCP Server（内置流式 Markdown 清洗引擎）。**

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-buffq-substack-mcp-5318c082/badge.svg)](https://www.tensorblock.co/mcp/servers/github-buffq-substack-mcp-5318c082)

[![npm version](https://img.shields.io/npm/v/%40buffq%2Fsubstack-mcp.svg)](https://www.npmjs.com/package/@buffq/substack-mcp)
[![CI](https://github.com/buffq/substack-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/buffq/substack-mcp/actions/workflows/ci.yml)
[![Node >=20](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

[English](./README.md) | [简体中文](./README_CN.md)

直接调用 Substack 官方公开纯 HTTP JSON 接口（同时支持 `*.substack.com` 与独立自定义域名如 `magazine.sebastianraschka.com`、`www.lennysnewsletter.com`、`newsletter.semianalysis.com`、`newsletter.pragmaticengineer.com`），通过流式 `htmlparser2` 将正文转换为干净的 **Markdown + 纯文本 + 去重外链**，并支持 35 个官方分类畅销榜、全站搜索与作者公开档案查询。

---

## 核心特性

- **零 API Key、零浏览器、仅 2 个运行时依赖（`htmlparser2` + `zod`）**：内存峰值 `< 100 MB`，秒级响应。
- **2026 游标分页（Cursor Pagination）与自定义域名原生兼容**：全面采用 `/api/v1/archive?sort=new&limit=N&cursor=...`，避免旧版 `offset=0` 导致的 HTTP 400 错误。
- **流式 `htmlparser2` Markdown 清洗**：自动剔除订阅弹窗按钮、图片放大浮层 SVG 与 `utm_*` 追踪参数，输出干净的 `bodyMarkdown`、`bodyText`、`outboundLinks` 与阅读时长估算 `readingTimeMinutes`。
- **内置 35 个官方分类与付费畅销榜**：支持中英文/Slug/ID 查询（如 `technology`、`finance`、`business`、`science`、`climate`），提取订阅量级信号（`rankingDetail`、`freeSubscriberOrderOfMagnitude`）与畅销徽章等级。
- **严格 SSRF 安全防护**：仅允许公网 HTTPS 域名，拦截 `localhost`、所有 IPv4/IPv6/数字 IP 字面量、内网/云元数据域名，并对重定向目标逐跳校验。

---

## 5 秒快速上手

环境要求：**Node.js >= 20**。

```bash
# 离线查看全部 35 个 Substack 官方分类
npx -y @buffq/substack-mcp categories

# 拉取 Technology 分类付费畅销榜前 10
npx -y @buffq/substack-mcp leaderboard technology --limit 10

# 拉取任意专栏最新文章（支持自定义域名）
npx -y @buffq/substack-mcp posts magazine.sebastianraschka.com --limit 5

# 获取单篇文章完整干净 Markdown 与外链
npx -y @buffq/substack-mcp post https://magazine.sebastianraschka.com/p/how-us-and-chinese-llms-build-on --format markdown

# 全站搜索 Substack 文章与作者
npx -y @buffq/substack-mcp search "AI agents" --limit 10

# 查询作者公开档案与订阅数据
npx -y @buffq/substack-mcp author semianalysis
```

---

## 本地 MCP Server 配置（Claude Desktop / Cursor / Antigravity）

```json
{
  "mcpServers": {
    "substack": {
      "command": "npx",
      "args": ["-y", "@buffq/substack-mcp", "serve"]
    }
  }
}
```

暴露 5 个只读 MCP 工具：`get_publication_posts`、`get_post_content`、`get_category_leaderboard`、`search_substack`、`get_author_profile`。

---

## 需要云端定时监控、批量采集与增量去重告警？

如需在云端定时监控数十个 Substack 专栏、批量导出 CSV/Excel/JSON 数据集、接入 n8n/Zapier 自动化工作流，并开启跨运行增量去重（仅对新发布文章计费，256 MB 内存低至 `$1.00 / 1,000 条`）：

👉 **使用 ClearBid Data 托管云端 Actor：** [Substack Newsletters, Posts & Leaderboards Scraper](https://apify.com/clearbid-data/substack-newsletters-posts-scraper)

## 协议

MIT © 2026 [buffq](https://github.com/buffq)
