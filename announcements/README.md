# 官方公告源（`announcements/`）

本目录中的 Markdown 文件会在文档站构建时由 `scripts/build-official-feeds.py` 转换为静态 JSON（`feed/announcements.json`），供客户端内置插件 `xcpc-official` 在「信息 → 动态」中拉取展示。

## 新增公告

在当前目录新建 `YYYY-MM-DD-<slug>.md` 文件并添加 YAML frontmatter：

```markdown
---
id: 2026-12-03-example
title: 公告标题
date: 2026-12-03
summary: 一句话摘要（可选，省略时自动取正文首段）
tags: [公告]
url: https://lihaoze123.github.io/xcpc-workstation/
author: XCPC Workstation
---

正文使用标准 Markdown 编写。
```

字段说明：

- `title`（必填）：公告标题。
- `date`（必填）：发布日期（`YYYY-MM-DD` 或带时区的 ISO-8601 时间戳）。
- `id`（可选）：唯一标识，默认使用文件名（不含 `.md`）。
- `summary`（可选）：列表页摘要，省略时自动从正文首段提取。
- `tags`（可选）：标签数组，默认 `["公告"]`。
- `url`（可选）：点击外链时打开的网址，默认指向官方文档站首页。
- `author`（可选）：作者名，默认 `XCPC Workstation`。

提交到 `main` 后，GitHub Actions 会自动重新构建并发布 `feed/announcements.json`。
