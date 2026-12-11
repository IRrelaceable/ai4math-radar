# TAG 与裸 API 对比实验报告

证据快照：2026-11-12T14:36:21+08:00。本报告仅汇总已保存记录，不调用模型，也不自动判数学正确。

## 当前结果

**zai-org/GLM-5.3已停止：第1题发生经核对的TAG系统失败，依据用户追加规则停止该模型。数学上的一对一错并未因此成立。**

本题裸API交付了经独立核验的正确答案，TAG未交付正式答卷。就这次案例的交付结果而言，裸调用更好；不能据此认定TAG给出了数学错误证明，或同一模型的数学能力下降。

已记录1个模型—题目配对；1对有与当前材料绑定的独立结论（可能包含系统故障审查，不等于取得两份数学答卷）。

数学分歧计数仍为0；本轮停止原因是系统失败，而非correct对incorrect。

## 题目与比较口径

沿用旧路线冻结题库：45道可运行题，按既有时间顺序逐题比较；不因旧实验答对而跳过，也不复用旧答卷。
同一配对须匹配服务、明确模型ID、原始题面及其哈希。TAG的真实分解、讨论、复核及工具使用属于被测系统；其额外调用和工具不能归因为等预算下纯提示词提升。
每组新建独立项目、会话和记忆，不能读取另一组答案、历史参考答案或外部审稿意见。真实输入、TAG模板版本和工作树、参数及工具配置须以运行材料核对。
数学停止仅在同题当前答卷经独立核验为correct与incorrect、且错误一方有具体数学理由和证据时触发。partial、unverified、infra_error及未判分均不能直接触发数学胜负；另行授权的系统失败停止见下一节。

## 停止规则的追加

初始停止规则是经独立核验出现数学一对一错。首题TAG故障出现后，用户于2026-11-12T14:23:54+08:00明确追加“计为TAG系统失败，停止该模型并报告”。
本轮系统停止依据这条观察故障后追加的授权，不能称为预先冻结的系统失败停止条件。原数学判分标签与数学停止函数保持分离；不把infra_error改成incorrect，也不从内部计划中选取一个数值拼成最终答卷。

## 实际服务与生成参数

以下从每次物理调用的request.json读取。未显式设置表示发送请求没有该字段，不证明不同提示或服务自动策略下的实际思考强度相同。TAG完整图、预算和工具权限另见其原生运行材料。

| 模型／题号 | 实验组 | 运行记录的服务地址 | 实际请求参数组合 |
| --- | --- | --- | --- |
| zai-org/GLM-5.3／1 | 裸 API | https://api.siliconflow.cn/v1 | [{"model": "zai-org/GLM-5.3", "max_tokens": 8192, "temperature": "未显式设置（服务默认）", "enable_thinking": "未显式设置（服务默认）", "thinking": "未显式设置（服务默认）", "thinking_budget": "未显式设置（服务默认）", "reasoning_effort": "未显式设置（服务默认）"}] |
| zai-org/GLM-5.3／1 | TAG | https://api.siliconflow.cn/v1 | [{"model": "zai-org/GLM-5.3", "max_tokens": 8192, "temperature": "未显式设置（服务默认）", "enable_thinking": "未显式设置（服务默认）", "thinking": "未显式设置（服务默认）", "thinking_budget": "未显式设置（服务默认）", "reasoning_effort": "未显式设置（服务默认）"}] |

## 配对结果

| 模型 | 次序／日期 | 题目／领域 | 裸 API 数学判定 | TAG答卷／系统状态 | 停止／结论 |
| --- | --- | --- | --- | --- | --- |
| zai-org/GLM-5.3 | 1／2021-10-27 | GSM8K首个公开测试题（代表题）／小学应用题 | 正确 | 系统失败／无正式答卷（未判数学错误） | 停止当前模型；TAG系统失败（用户后加规则） |

## 调用、token 与耗时

| 模型／题号 | 实验组 | 执行状态 | 已记录调用尝试 | 输入tokens | completion tokens | 其中reasoning tokens | total tokens | 整组耗时（秒） |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| zai-org/GLM-5.3／1 | 裸 API | completed_unverified | 1 | 88 | 248 | 104 | 336 | 4 |
| zai-org/GLM-5.3／1 | TAG | no_final_answer | 1 | 625 | 1771 | 1368 | 2396 | 24 |

计量包括wire目录下所有调用尝试，含失败、重试和未取得最终usage的请求，不只统计最后一次成功。未知usage保留未知；“已知小计”不是完整消耗，也不代表其他调用免费。reasoning按服务端已报告字段单列，不再次加到completion或total。
completed_unverified等原始状态记录生成当时的运行结果；correct来自后续独立数学审查，两者属于不同时间和证据层，不能把生成成功直接等同答案正确。
整组耗时取运行记录的实际起止，不把各调用时长相加冒充整组墙钟时间。费用尚无经核对的费率和账单时不估价；API Key可访问模型列表也不保证任意模型推理或余额已经验收。

## 同题资源比较

仅完整的两组记录计算比值；比值为TAG／裸API，大于1表示TAG使用更多该项资源，不表示数学质量自动更差。

| 模型／题号 | total tokens比 | 调用尝试数比 | 墙钟耗时比 |
| --- | --- | --- | --- |
| zai-org/GLM-5.3／1 | 7.131× | 1.000× | 6.000× |

## 数学审查、质量与工具记录

### zai-org/GLM-5.3 · 第1题：GSM8K首个公开测试题（代表题）

**原题全文**

Janet的鸭子每天产16枚蛋。她每天早餐吃3枚，并用4枚为朋友烤松饼。剩余的蛋每天在农贸市场按每枚2美元出售。她每天卖蛋收入多少美元？请写出计算过程。

题干哈希：`d729c1dd9f1e3c375510600dce2dacd04b0bf9a68d15b3cbbf2c35eb8f9811b6`。两组实际身份匹配：true。

TAG配置为`tag.template.math-derivation-layered@1.0.2`，编译图含25个模块、30条连接；真实模型调用记录为1次。
原生事件中实际触发模型的模块：flow-task-scheduler；已记录成功步骤3项。配置图的模块数不代表全部模块已执行。
原生事件中记录的工具事件数：0；不把已配置的工具当成本次已执行检索或计算。
形式证明模式：False（原配置：True）；实际代码HEAD `f628beb356b17f89f8522ff3ce7602b93877f19a`，工作树差异记录135项，不能冒称干净发行版。
原生配置启用工具绑定1项，其中restricted SymPy绑定1项；本次实际工具使用按上述事件数记录。
[实际模板、工具与预算清单](<C:/Users/PC/Desktop/math-progress-tracker/experiments/tag-api-ab-2026-11-12/runs/zai-org__GLM-5.3/early-2021-gsm8k-example/tag/native_evidence/native_manifest.json>)；manifest SHA256 `d1d638e8dbcd04eb11469aad2118d8a42e4923cf1fc06019ccf967d8246c6650`。

原生调度预算／并发：maxModelCalls=96、maxWallSeconds=1200、maxAttempts=3、maxWorkers=1；maxOutputTokens=8192。这些是实际配置，不声称无限；预算中断也不算数学错误。

TAG原生运行状态为failed，故障码为`E_RESEARCH_ORIGINAL_TARGET_CHANGED`。原生失败事件、当前runId及文件哈希均已对照；当前TAG结果文件与故障审查绑定，未使用不存在的最终答卷哈希。
本次实际止于初始规划／原题目标校验，不能称25个模块都已跑完，后续完整研究、证明、复核和最终写稿链路未完成。
独立故障复核：最终任务增加的assumptions与原题constraints=[]不相等，触发原生目标锁。题干statement完全相同，网络/鉴权/模型身份均正常。
本次原生终止原因是目标合同拒绝，非预算耗尽。

具体失败字段（由已保存规划与同一原生门禁的离线重放核对）：

| 项目 | 本次观察 |
| --- | --- |
| 原题statement | 与最终任务statement逐字相同：true |
| 原始constraints | [] |
| 最终任务assumptions | ["沿用task-1的数量流假设与task-2的单价假设", "最终解答必须先求剩余蛋数再乘以单价，完整展示计算过程"] |
| assumptions相等检查 | false，触发目标锁拒绝 |
| targetStatement | 本门禁是否比较该字段：false；不能将规划里的18美元当成最终答卷 |

[故障字段、源代码及离线复现详情](<C:/Users/PC/Desktop/math-progress-tracker/experiments/tag-api-ab-2026-11-12/diagnostics/first_tag_failure.json>)；诊断分类：tag_native_initial_plan_contract_failure。
本次没有为使流程通过而替模型清空assumptions、修改TAG合同或重跑覆盖首次失败。未来若修复，应另开有版本记录的实验。
- [原生失败事件](<C:/Users/PC/Desktop/math-progress-tracker/experiments/tag-api-ab-2026-11-12/runs/zai-org__GLM-5.3/early-2021-gsm8k-example/tag/native_evidence/events.json>)；SHA256 `9c325f10f47245e1291fb823c796599f16e93823d0d19ec5b3231568b7063ae2`。

- **裸 API**：正确。执行状态：completed_unverified。
  - API层：HTTP状态['200']；finish_reason ['stop']；实际模型['zai-org/GLM-5.3']；全部返回模型身份核对通过：true。
  - 当前答卷：[查看原文](<C:/Users/PC/Desktop/math-progress-tracker/experiments/tag-api-ab-2026-11-12/runs/zai-org__GLM-5.3/early-2021-gsm8k-example/bare/answer.md>)；SHA256 `5fc4111f2ecba6118a158b3fbdf2878fce22ae64a03062d589b5a0d18ed08ab5`。
  - 独立审查理由：完整提交了原题要求的计算：16−3−4=9枚，9×2=18美元/天；单位、条件及结论均正确。
- **TAG**：系统失败／无正式答卷（未判数学错误）。执行状态：no_final_answer。
  - API层：HTTP状态['200']；finish_reason ['stop']；实际模型['zai-org/GLM-5.3']；全部返回模型身份核对通过：true。
  - 独立审查理由：原生规划合同检查阻断，未提交最终答卷。内部计划的9枚、18美元计算正确，不能将它冒充最终答案或标成数学错误。
- [独立审查及具体证据](<C:/Users/PC/Desktop/math-progress-tracker/experiments/tag-api-ab-2026-11-12/reviews/zai-org__GLM-5.3/early-2021-gsm8k-example.json>)；[两组运行与逐次调用记录](<C:/Users/PC/Desktop/math-progress-tracker/experiments/tag-api-ab-2026-11-12/runs/zai-org__GLM-5.3/early-2021-gsm8k-example>)。

## 解释范围

本实验按时间线前缀运行，并在首个已核验分歧处停止，属于诊断性案例搜索。单模型、单次运行和非随机停止前缀不能推断总体胜率、统计显著性或跨任务稳定增益。
若TAG调用更多模型请求、使用检索或计算，其胜负只支持本次完整系统在该题的表现；不能自动解释为等token、等时间或纯编排的因果收益。双方正确时仍需分别比较证明完整性与成本，长答案和内部自评分都不自动更好。
模型输出错误与运行环境异常分别记录；未完成的证明、输出截断、断流、预算或工具失败不能仅因耗时和无答卷判成数学错误。数学结论由独立核验给出，不由报告程序生成。

## 可复查材料

- [冻结题面与顺序](<C:/Users/PC/Desktop/math-progress-tracker/experiments/tag-api-ab-2026-11-12/dataset.json>)；[题面及来源哈希核验](<C:/Users/PC/Desktop/math-progress-tracker/experiments/tag-api-ab-2026-11-12/dataset_validation.json>)。
- [题库与判分口径](<C:/Users/PC/Desktop/math-progress-tracker/experiments/tag-api-ab-2026-11-12/TASK_DATASET_AUDIT.md>)。
- [冻结实验配置](<C:/Users/PC/Desktop/math-progress-tracker/experiments/tag-api-ab-2026-11-12/EXPERIMENT_PLAN.md>)；[TAG真实运行入口与边界](<C:/Users/PC/Desktop/math-progress-tracker/experiments/tag-api-ab-2026-11-12/TAG_RUNTIME_AUDIT.md>)。
- [旧任务停止记录](<C:/Users/PC/Desktop/math-progress-tracker/experiments/tag-api-ab-2026-11-12/previous_work_stop.json>)。
- [观察故障后的用户系统停止授权](<C:/Users/PC/Desktop/math-progress-tracker/experiments/tag-api-ab-2026-11-12/stop_policy.json>)（若尚未创建则未生效）。
