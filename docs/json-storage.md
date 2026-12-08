# JSON 存储与发布

生产默认使用 JSON，网页和 GitHub Actions 不依赖 SQLite。原有 SQLite 留在本地用于核对和历史回退，不上传。

## 更新网站

1. 本地修改内容或采集后，提交并推送公开 JSON 和代码到 `main`。
2. GitHub Actions 自动构建中文站与英文站并部署 Pages。
3. 也可以在 Actions → Publish site → Run workflow 手动重建；默认不勾选 `sync`，不会调用采集 API。

只有明确勾选 `sync` 才采集。API 配置继续使用仓库 Secrets；没有定时触发器。

## 数据范围

- 公开：`data/ingested/events.json`、去重指纹、来源和 watch 必要进度，以及手动维护的数据源配置。
- 本地：原始材料、正文缓存、发现缓存、待核验/翻译队列、更新历史、排除记录和 SQLite 备份。
- 网站：构建生成的 `public/data/zh.json`、`en.json` 及静态页面，不包含原始材料和重试队列。

Actions 只提交明确列出的公开状态文件。未完成工作的来源游标保持在先前进度，下一次干净运行会重新抓取；原文缓存和完整队列可在本地续跑。未完成的 watch 变化也保留旧基线，以便重新检测。失败响应正文不进入公开进度文件。

## 查重与更新

按拥有该来源的规范 URL 查重，arXiv abs/pdf/v1 别名识别为同一记录；后续论文版本保留独立身份。未变化的内容不重写；更新保留 ID、slug、创建时间并记录本地历史。自动记录不能覆盖策展核心字段。相关研究继续保持独立事件，正文引用证据用于建立关联。

每个 JSON 文件通过临时文件与原子替换写入。同步事务先暂存事件、指纹和队列修改，失败时回滚；进程被强行终止时，多个文件不具备数据库级崩溃原子性，因此写入保持幂等，进度落后时可安全重试。

## 验证

```powershell
npm test
npm run typecheck
npm run data
npm run audit:data
npm run replay:cached-evidence
npm run build:site
```

缓存正文回放依赖本地原文；不把正文缓存推到公开仓库。SQL 相关代码仅保留为本地迁移与对照工具，常规命令不会创建或读取数据库。
