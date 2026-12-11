/** User-supplied local experiments, separate from the original research results. */
type Text = { zh: string; en: string };
export type TestVerdict = 'correct' | 'incorrect' | 'partial' | 'system-failure' | 'ungraded';
export interface TestRun {
  model: string;
  mode: Text;
  verdict: TestVerdict;
  note: Text;
  tokens?: number;
  duration?: string;
}
export interface LabTestReport {
  number: number;
  archiveId: string;
  date: string;
  title: Text;
  summary: Text;
  scope: Text;
  /** Full original report or a faithful HTML reading copy of the Markdown. */
  reader: string;
  original: string;
  format: 'PDF' | 'Markdown';
  pages?: number;
  runs: TestRun[];
}
const text = (zh: string, en: string): Text => ({ zh, en });
const bare = text('裸 API', 'Direct API');
const pdf = (number: number) => `/reports/math-archive/problem-${String(number).padStart(2, '0')}.pdf`;
const run = (model: string, verdict: TestVerdict, zh: string, en: string, tokens?: number, duration?: string): TestRun =>
  ({ model, mode: bare, verdict, note: text(zh, en), tokens, duration });

export const LAB_TEST_REPORTS: LabTestReport[] = [
  {
    number: 1, archiveId: 'lab-02', date: '2026-11-12',
    title: text('GSM8K 卖蛋应用题：TAG 与裸 API', 'GSM8K egg-selling problem: TAG vs direct API'),
    summary: text('裸 API 的 18 美元答案经报告独立核验为正确；TAG 在初始规划的目标合同检查处终止，未提交正式答卷。此次交付差异不属于数学一对一错。',
      'The report verifies the direct answer of $18. TAG stopped at the initial planning contract check without a final answer; this is a delivery failure, not a correct-versus-incorrect mathematical pair.'),
    scope: text('单模型、单次配对，不能推断总体胜率。停止 TAG 的系统失败规则是在观察故障后追加；不能将内部计划的正确计算当作已交付答卷。',
      'One model and one pair do not establish an overall win rate. The system-failure stopping rule was added after the failure; correct calculations inside a plan are not a delivered answer.'),
    reader: '/reports/math-archive/problem-01.html', original: '/reports/math-archive/problem-01.md', format: 'Markdown',
    runs: [
      run('GLM-5.3', 'correct', '16 − 3 − 4 = 9 枚，9 × 2 = 18 美元/天。', '16 − 3 − 4 = 9 eggs; 9 × 2 = $18/day.', 336, '00:00:04'),
      { ...run('GLM-5.3', 'system-failure', 'E_RESEARCH_ORIGINAL_TARGET_CHANGED；无正式答卷，未判数学错误。',
        'E_RESEARCH_ORIGINAL_TARGET_CHANGED; no final answer, not graded mathematically incorrect.', 2396, '00:00:24'), mode: text('TAG', 'TAG') },
    ],
  },
  {
    number: 2, archiveId: 'lab-03', date: '2026-10-27',
    title: text('两个 IMO 来源代数代表题', 'Two adapted IMO algebra problems'),
    summary: text('报告核验 GLM-5.3 的 A、B 两题均正确：A 的充要条件为 a > 0 且 a²/3 < b² < a²；B 的最优常数为 C = 3。',
      'The report verifies both GLM-5.3 solutions: A requires a > 0 and a²/3 < b² < a²; B has optimal constant C = 3.'),
    scope: text('2026-10-27 原报告的分题摘录，实际运行于 10 月 23 日。A 强于历史 miniF2F 弱形式，B 改为求最优常数；自然语言作答不等于 Lean 工程复现。',
      'Excerpt from the 27 Oct report; the run was on 23 Oct. A is stronger than the historical miniF2F statement and B asks for an optimal constant. Natural-language solving is not a Lean reproduction.'),
    reader: pdf(2), original: pdf(2), format: 'PDF', pages: 4,
    runs: [{...run('GLM-5.3', 'correct', '必要性、充分性构造、严格边界和最优性均通过报告核查。',
      'Necessity, constructive sufficiency, strict boundaries and optimality pass the report’s review.'), mode: text('独立测试 / 原报告摘录', 'Independent test / report excerpt')}],
  },
  {
    number: 3, archiveId: 'lab-09', date: '2026-10-27',
    title: text('IMO 2025 第一题：晴朗直线', 'IMO 2025 Problem 1: sunny lines'),
    summary: text('报告核查了一份未提交草稿的完整主证明，得到 k ∈ {0, 1, 3}；正式最终答卷通道为空，交付状态记为部分完成。',
      'The report verifies the main proof in an unsubmitted draft, giving k ∈ {0, 1, 3}. The final-answer channel was empty, so delivery is recorded as partial.'),
    scope: text('不能把思考草稿包装成正式答卷，也不能把停滞或截断判成数学错误；仅核查所标主要草稿，不声称全部长记录正确，更不代表完整 IMO 六题复现。',
      'A reasoning draft is not a submitted final answer. Stalling or truncation is not a mathematical error; only the identified draft was reviewed, not every trace or all six IMO problems.'),
    reader: pdf(3), original: pdf(3), format: 'PDF', pages: 3,
    runs: [{ ...run('GLM-5.3', 'partial', '草稿主证明核查通过；未交付可见的完整最终答卷。',
      'Main draft proof passes review; no complete visible final answer was delivered.'), mode: text('独立测试 / 草稿核查', 'Independent test / draft review') }],
  },
  {
    number: 4, archiveId: 'lab-10', date: '2026-10-27',
    title: text('梯度下降函数值轨迹凸性', 'Convexity of gradient-descent objective trajectories'),
    summary: text('报告对完整答卷的独立核查为 verified_correct：证明所有欧氏维度下 η ≤ 7/(4L) 的充分性，并用分段 Huber 反例证明常数 7/4 最优。',
      'The report grades the complete answer verified_correct: η ≤ 7/(4L) suffices in every Euclidean dimension, with piecewise Huber counterexamples establishing optimality.'),
    scope: text('核查对象是实际提交的完整答卷，而非模型的自报核验或旧草稿；这是公开自然语言数学题的复测，不确认原创性或复现原研究系统。',
      'The reviewed object is the submitted answer, not self-reported verification or an earlier draft. This public natural-language test does not establish originality or reproduce the original research system.'),
    reader: pdf(4), original: pdf(4), format: 'PDF', pages: 5,
    runs: [{...run('GLM-5.3', 'correct', '完整充分性证明及所有更大步长的反例通过报告逐式核查。',
      'The report checks the sufficiency proof and counterexamples for every larger step size.'), mode: text('独立测试 / 原报告摘录', 'Independent test / report excerpt')}],
  },
  {
    number: 5, archiveId: 'lab-11', date: '2026-11-20',
    title: text('双高斯混沌四阶矩界', 'Fourth-moment bound for a sum of two Gaussian chaoses'),
    summary: text('五个模型各有一份完整原始答卷，报告核验均未通过。多轮 TAG 仅留下部分有效中间推导，未形成可评的原题答卷。',
      'Five models each supplied a complete original answer; all five fail the report’s review. TAG runs produced some valid intermediate derivations but no gradable full answer.'),
    scope: text('TAG、Gitee 和内部网关的未交卷记录保留为未判。DeepSeek V4 Pro 的阿里云历史“通过 GPT 核验”只有记载，缺原稿与核验日志，不计作可独立复核的成功；完整证明、反例和内嵌证据包见原报告。',
      'Undelivered TAG, Gitee and gateway runs remain ungraded. A historical Alibaba Cloud success claim lacks the answer and review logs and is not counted as independently reproducible success. The original includes proofs, counterexamples and embedded evidence.'),
    reader: pdf(5), original: pdf(5), format: 'PDF', pages: 25,
    runs: [
      run('GLM-5.3', 'incorrect', '完整续接稿中的关键混合通道估计被精确反例否定。', 'Exact counterexamples refute key mixed-channel estimates in the completed continuation.'),
      run('DeepSeek V4.1 Flash', 'incorrect', '完整答卷的关键估计未通过报告核验。', 'Key estimates in the complete answer fail the report’s review.'),
      run('Hy4 Preview', 'incorrect', '将固定阶混沌估计直接推广到有限阶之和，缺少所需论证。', 'A fixed-chaos estimate is extended to finite sums without the necessary argument.'),
      run('DeepSeek V4 Pro', 'incorrect', '硅基流动完整稿的系数、混合矩及逐阶比较存在问题。', 'The SiliconFlow answer has problems in coefficients, mixed moments and order comparisons.'),
      run('Kimi K3.1 Pro', 'incorrect', '完整原稿未通过报告中的数学核验。', 'The complete original answer fails the report’s mathematical review.'),
      { ...run('GLM-5.3 / DeepSeek', 'ungraded', 'TAG 等多轮试验未交付可评整题答卷，不能记为数学错误。',
        'TAG and other multi-round runs lack a gradable complete answer; they are not graded mathematically incorrect.'), mode: text('TAG / 历史续跑', 'TAG / historical continuations') },
    ],
  },
  {
    number: 6, archiveId: 'lab-12', date: '2026-11-25',
    title: text('带擦除 NICD 多数最优性', 'Majority optimality in erased NICD'),
    summary: text('报告核验两份正确、两份错误。正确答卷给出 n = 5、p = 2/5 的反例，目标值相较五位多数函数严格增加 3/2500。',
      'The report grades two answers correct and two incorrect. Correct answers give n = 5, p = 2/5 counterexamples with a strict gain of 3/2500 over five-bit majority.'),
    scope: text('四模型采用同题、通用提示及硅基流动裸 API。推理 token 已计入输出，费用为报告按公开单价的估算；正确否定方向但给错反例仍判错误。',
      'Four direct SiliconFlow runs use the same problem and generic prompt. Reasoning tokens are included in output; costs are estimates at published rates. A correct negative direction with an invalid counterexample is still incorrect.'),
    reader: pdf(6), original: pdf(6), format: 'PDF', pages: 11,
    runs: [
      run('DeepSeek V4 Pro', 'incorrect', '错误地肯定多数函数总是最优。', 'Incorrectly concludes that majority is always optimal.', 136718, '00:49:46'),
      run('DeepSeek V4.1 Flash', 'correct', '五变量嵌套多数反例及精确值核验通过。', 'Five-variable nested-majority counterexample and exact values pass review.', 74946, '00:15:14'),
      run('GLM-5.3', 'incorrect', '所给七位/九位多数函数比较不构成反例。', 'The proposed seven-/nine-bit majority comparison is not a counterexample.', 133031, '00:24:54'),
      run('Hy4 Preview', 'correct', '加权五位阈值函数反例及严格差复算通过。', 'Weighted five-bit threshold counterexample and strict difference pass review.', 79649, '00:19:09'),
    ],
  },
  {
    number: 7, archiveId: 'lab-13', date: '2026-11-30',
    title: text('标准 Nesterov 迭代的点收敛', 'Point convergence of the standard Nesterov iteration'),
    summary: text('四份完整答卷在报告中均判错误。问题的肯定结论成立，但这些答卷在下标、能量论证或聚点唯一性等关键步骤上未完成有效证明。',
      'All four complete answers are graded incorrect. The positive result holds, but these answers fail in indexing, energy arguments or the uniqueness-of-cluster-points step.'),
    scope: text('判定针对题设的标准平方根参数递推，不能新增强凸性、唯一最小点或严格阻尼等假设；有正确中间推导不等于完成整题证明。',
      'Grading concerns the exact square-root parameter recurrence without added strong convexity, a unique minimizer or strict damping. Valid intermediate steps are not a complete proof.'),
    reader: pdf(7), original: pdf(7), format: 'PDF', pages: 16,
    runs: [
      run('DeepSeek V4 Pro', 'incorrect', '动量下标错误使关键能量单调性失效。', 'An incorrect momentum index invalidates the claimed energy monotonicity.', 108084, '00:37:59'),
      run('Hy4 Preview', 'incorrect', '有效中间能量分析之后缺少聚点唯一性论证。', 'Valid intermediate energy analysis does not complete the uniqueness argument.', 79050, '00:18:27'),
      run('DeepSeek V4.1 Flash', 'incorrect', '完整答卷未通过报告逐步核验。', 'The complete answer fails the report’s step-by-step review.', 71873, '00:13:34'),
      run('GLM-5.3', 'incorrect', '完整答卷未给出符合全部原题假设的有效证明。', 'The complete answer does not prove the result under all original assumptions.', 133750, '00:28:56'),
    ],
  },
  {
    number: 8, archiveId: 'lab-15', date: '2026-11-30',
    title: text('嵌套凸集追逐', 'Nested convex-body chasing'),
    summary: text('报告核验四份答卷均正确：均构造二维嵌套非空紧凸集，使 Follow-the-Leader 的移动代价与离线最优代价之比任意大。',
      'All four answers pass the report’s review: each constructs nested nonempty compact convex sets in two dimensions with arbitrarily large Follow-the-Leader/OPT ratio.'),
    scope: text('四模型以硅基流动裸 API 各提交一次原题和通用提示。核验涵盖凸性、嵌套性、最小范数点及代价估计；不是声称所有凸体追逐算法都没有常数竞争比。',
      'Each model receives one direct SiliconFlow request with the problem and generic prompt. Review covers convexity, nesting, minimum-norm points and costs, not an impossibility claim for all convex-body-chasing algorithms.'),
    reader: pdf(8), original: pdf(8), format: 'PDF', pages: 18,
    runs: [
      run('DeepSeek V4 Pro', 'correct', '交替射线及支持半平面的构造和代价界通过。', 'Alternating-ray/supporting-halfplane construction and cost bounds pass.', 48472, '00:16:56'),
      run('Hy4 Preview', 'correct', '两射线上点列后缀凸包的构造通过。', 'Suffix convex hulls of alternating-ray points pass review.', 29971, '00:06:41'),
      run('DeepSeek V4.1 Flash', 'correct', '完整反例构造与估计通过报告核验。', 'The complete counterexample and estimates pass the report’s review.', 25566, '00:06:02'),
      run('GLM-5.3', 'correct', '完整反例构造与估计通过报告核验。', 'The complete counterexample and estimates pass the report’s review.', 69254, '00:13:41'),
    ],
  },
];

export function testReportFor(archiveId: string): LabTestReport | undefined {
  return LAB_TEST_REPORTS.find(report => report.archiveId === archiveId);
}
