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

同一历史页面可以证明多个不同里程碑，策展记录按事件身份、日期和进展类型分别保留。同一事件、同一日期、同一类型的来源别名仍会合并，并保留种子记录的详情地址。

## 手动补查与正文核对

```powershell
npm run sync:discovery -- --include-new
npm run sync:documents -- --limit=100
npm run tracking:reconcile
npm run tracking:reconcile -- --write
npm run sync -- --source=event-response-search --pending-only --limit=20

# 仅处理可确认的已有事件后续，独立历史论文保留在候选材料中
npm run sync -- --source=event-response-search --pending-only --tracking-only --limit=20
```

`--include-new` 将新增事件身份补入未完成轮次，保留原轮次起点和分页进度。全量检索使用较小查询分组，连续三个分区失败就结束本批；未尝试目标保持未完成，限流时按冷却时间续跑。

正文补读逐条保存检查点，完成后自动用本地正文核对关联；全量采集也会执行这一步。独立研究引用旧工作时补充关联，不直接视作核验。人工关系保持不变；改变已被引用的事件身份需要进一步核实。`tracking:reconcile` 可以单独预览，只有 `--write` 写入。此步骤不联网、不调用模型。结果保存在本地发现报告和 `.cache/tracking-reconciliation`。

`--pending-only` 不抓取新的信源列表，只处理已保存材料；`--limit` 同时限制本批处理数量，未选中的材料保持待处理，不会被误标为完成。正文获取和模型处理仍按现有采集流程执行，远程抓取的原状态不会因本地处理而被改写为成功。

`--tracking-only` 在解读生成前核对关联，只接收同事件更新、明确跨事件回应或已确认的项目延续。仅有背景引用的独立历史研究保留原始材料和暂缓原因，跳过解读生成及新增入库。入库前会再次核对，避免关联变化后误收独立条目。

元数据没有具体事件线索、也没有缓存正文证据的材料，先保留为未确认候选；有具体线索时才抓取正文核对。仅引用原论文形成的普通 `related` 关系不视为已确认后续。

这些命令均为手动运行，不启用定时采集；抓取成功、正文读取、关联确认与全量轮次完成分别统计。

## 验证

人工确认不在收录范围的事件登记在 `data/curation/excluded-events.json`，包含来源、理由和审核日期。展示合并、采集前置筛选及入库都执行同一份排除决定；arXiv 版本、摘要/全文/PDF/DOI 链接变化不会重新收录，引用这些论文的其他数学研究仍可正常入库。

`npx tsx scripts/apply-scope-exclusions.ts` 预览这些决定对现有 JSON 数据的影响，添加 `--write` 后先备份再移除，保留原始材料快照和本地归档。该命令不采集新材料、不运行模型、不发布站点。更改排除决定前应复核来源与研究贡献；不把“出现几何、Lean、符号回归”等词本身当作研究对象属于数学的证据。

```powershell
npm test
npm run typecheck
npm run data
npm run audit:data
npm run replay:cached-evidence
npm run build:site
```

缓存正文回放依赖本地原文；不把正文缓存推到公开仓库。SQL 相关代码仅保留为本地迁移与对照工具，常规命令不会创建或读取数据库。
