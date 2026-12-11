# 应用类越界事件清理（2026-12-09）

检查时间：2026/12/9 03:14:43（北京时间）。本地更新，未同步发布。

已筛查 1,132 条合并记录的标题，对 81 条领域信号命中项和其他疑似应用类条目复核摘要与贡献；对化学、脑电、RNA、临床、三维视觉及部分物理/安全边界案例查阅原始论文页面。
收录标准：主要成果须直接服务数学问题求解、证明、形式化、符号计算或数学研究基础设施。仅使用几何、定理、符号回归、Lean 或密码学证明解决行业任务，不据此纳入。一般数学界的人员、机构、资助和社区事件沿用现有生态范围。

本次移除 68 条站点记录，对应 61 篇论文或独立事件（包括同一论文的版本记录）。中英文各从 1,130 条降到 1,062 条；合并来源记录为 1,064 条。原始候选材料保留，82 份材料增加范围排除理由，移除条目的完整记录另有本地归档。

新增持久排除清单，按 slug 和原始来源身份拦截。arXiv 的版本号、摘要/全文/PDF/DOI 链接变化不能绕过；仅引用被移除论文的数学研究不受影响。规则在展示合并、采集前置筛选及最终入库生效。

保留了 LLM-SR 等通用符号回归方法、量子力学的自动定理证明/形式化基准，以及 Navier–Stokes、MechAlign、LEGO-Prover 等数学研究与后续关联。边界条目没有仅凭应用领域关键词批量删除。

验证：551 项测试与类型检查通过；带缓存正文的关系回放 22/22、写入路径 22/22，MechAlign 目标保持正确；434 项 JSON 查询对照通过。中英文静态构建通过，逐项确认移除的旧详情页不再导出，剩余记录未被改写，原始材料快照保持一致，引用和事件关联无断链。

以下为逐条决定；原文链接与分类理由同时保存在 data/curation/excluded-events.json。

| 事件或论文 | 分类 | 移除理由 |
| --- | --- | --- |
| [A Machine-Learned Symbolic Committor for a Chemical Reaction: Isomerization in Retinal and p-Coumaric Acid](https://arxiv.org/abs/2604.24245v3) | chemistry-biology | 主要成果是化学反应、生物分子或材料性质的解释与预测，数学表达和模型属于应用工具。 |
| [UMR: A Lean-Style Language for Representation and Structural Verification of Organic Reaction Mechanisms](https://arxiv.org/abs/2611.36803) | chemistry-biology | 主要成果是化学反应、生物分子或材料性质的解释与预测，数学表达和模型属于应用工具。 |
| [Mathematical Invariant-Enabled Topological Neural Networks for Molecular and Materials Property Prediction](https://arxiv.org/abs/2610.07712) | chemistry-biology | 主要成果是化学反应、生物分子或材料性质的解释与预测，数学表达和模型属于应用工具。 |
| [Electronic Density versus Geometry for Machine-Learned Molecular Absorption Spectra](https://arxiv.org/abs/2610.03444) | chemistry-biology | 主要成果是化学反应、生物分子或材料性质的解释与预测，数学表达和模型属于应用工具。 |
| [Auditable Algebraic Counting Field for Cryptic-Pocket Detection from Apo Structures](https://arxiv.org/abs/2610.00988) | chemistry-biology | 主要成果是化学反应、生物分子或材料性质的解释与预测，数学表达和模型属于应用工具。 |
| [Sequence-Informed Geometric Evaluation of RNA 3D Structures](https://arxiv.org/abs/2609.10644) | chemistry-biology | 主要成果是化学反应、生物分子或材料性质的解释与预测，数学表达和模型属于应用工具。 |
| [Accelerating scientific discovery with Co-Scientist](https://arxiv.org/abs/2502.18864) | chemistry-biology | 主要成果是化学反应、生物分子或材料性质的解释与预测，数学表达和模型属于应用工具。 |
| [SciAgents: Automating scientific discovery through multi-agent intelligent graph reasoning](https://arxiv.org/abs/2409.05556) | chemistry-biology | 主要成果是化学反应、生物分子或材料性质的解释与预测，数学表达和模型属于应用工具。 |
| [MedLean: A Modest Step Toward Reviving Formal Medical Verification as a Safety World Model in the Era of MLLMs](https://arxiv.org/abs/2612.06157) | medicine-neuroscience | 主要任务是临床决策、脑电建模或神经影像分析，没有以数学研究能力为主要贡献。 |
| [Can AI help build a healthier future?](https://www.microsoft.com/en-us/research/podcast/can-ai-help-build-a-healthier-future/) | medicine-neuroscience | 主要任务是临床决策、脑电建模或神经影像分析，没有以数学研究能力为主要贡献。 |
| [Proof-Grounded Patient-Specific Clinical Explanations from Knowledge-Graph Reasoning](https://arxiv.org/abs/2610.06549v2) | medicine-neuroscience | 主要任务是临床决策、脑电建模或神经影像分析，没有以数学研究能力为主要贡献。 |
| [SPERA: Spherical Prior EEG Foundation Model with Geometry- and Frequency-Aware Latent Prediction](https://arxiv.org/abs/2610.10571v2) | medicine-neuroscience | 主要任务是临床决策、脑电建模或神经影像分析，没有以数学研究能力为主要贡献。 |
| [Proof-Grounded Patient-Specific Clinical Explanations from Knowledge-Graph Reasoning](https://arxiv.org/abs/2610.06549) | medicine-neuroscience | 主要任务是临床决策、脑电建模或神经影像分析，没有以数学研究能力为主要贡献。 |
| [SPERA: Spherical Prior EEG Foundation Model with Geometry- and Frequency-Aware Latent Prediction](https://arxiv.org/abs/2610.10571) | medicine-neuroscience | 主要任务是临床决策、脑电建模或神经影像分析，没有以数学研究能力为主要贡献。 |
| [Benchmarking Vision-Language Models on Synapse and Neuron Proofreading in Connectomics](https://arxiv.org/abs/2609.36492) | medicine-neuroscience | 主要任务是临床决策、脑电建模或神经影像分析，没有以数学研究能力为主要贡献。 |
| [What masking geometry works best for EEG foundation models?](https://arxiv.org/abs/2609.33487) | medicine-neuroscience | 主要任务是临床决策、脑电建模或神经影像分析，没有以数学研究能力为主要贡献。 |
| [Four from MIT named 2026 Searle Scholars](https://news.mit.edu/2026/four-from-mit-named-searle-scholars-0520) | medicine-neuroscience | 主要任务是临床决策、脑电建模或神经影像分析，没有以数学研究能力为主要贡献。 |
| [MechBench: Can AI Scientific Agents Discover Mechanisms Beyond Phenomenal Laws?](https://arxiv.org/abs/2609.35515v2) | physics-engineering | 主要任务是物理机制、量子控制、机器人或工程应用，未形成直接面向数学研究的成果。 |
| [FormalGen: Agentic formalization and verification of physical mechanisms for compositional design](https://arxiv.org/abs/2611.41809) | physics-engineering | 主要任务是物理机制、量子控制、机器人或工程应用，未形成直接面向数学研究的成果。 |
| [QMaxCal: Decoherence-Aware Quantum Optimal Control via Girsanov's Theorem](https://arxiv.org/abs/2606.19947v2) | physics-engineering | 主要任务是物理机制、量子控制、机器人或工程应用，未形成直接面向数学研究的成果。 |
| [PhysElite: How Far Are LLMs from Solving Olympiad-Level Physics Problems?](https://arxiv.org/abs/2608.25097v5) | physics-engineering | 主要任务是物理机制、量子控制、机器人或工程应用，未形成直接面向数学研究的成果。 |
| [LEAP: Lean as Policy for Verifiable Robot Control](https://arxiv.org/abs/2611.36564) | physics-engineering | 主要任务是物理机制、量子控制、机器人或工程应用，未形成直接面向数学研究的成果。 |
| [Ian Buck Kicks Off NVIDIA’s Week at SC26 as Science Enters the Age of Agents](https://blogs.nvidia.com/blog/ian-buck-sc26/) | physics-engineering | 主要任务是物理机制、量子控制、机器人或工程应用，未形成直接面向数学研究的成果。 |
| [Counterexample-driven autonomous research with application to excess radiated energy in a Z-pinch](https://arxiv.org/abs/2611.03721v2) | physics-engineering | 主要任务是物理机制、量子控制、机器人或工程应用，未形成直接面向数学研究的成果。 |
| [Counterexample-driven autonomous research with application to excess radiated energy in a Z-pinch](https://arxiv.org/abs/2611.03721) | physics-engineering | 主要任务是物理机制、量子控制、机器人或工程应用，未形成直接面向数学研究的成果。 |
| [MechBench: Can AI Scientific Agents Discover Mechanisms Beyond Phenomenal Laws?](https://arxiv.org/abs/2609.35515) | physics-engineering | 主要任务是物理机制、量子控制、机器人或工程应用，未形成直接面向数学研究的成果。 |
| [Learning the Geometry of Collider Events with Metric-Aware Deep Sets](https://arxiv.org/abs/2609.12024) | physics-engineering | 主要任务是物理机制、量子控制、机器人或工程应用，未形成直接面向数学研究的成果。 |
| [MIT projects selected for funding under US Department of Energy’s Genesis Mission](https://news.mit.edu/2026/mit-projects-selected-funding-under-doe-genesis-mission-0723) | physics-engineering | 主要任务是物理机制、量子控制、机器人或工程应用，未形成直接面向数学研究的成果。 |
| [NSF renews support for MIT-led AI and physics institute, expanding a new model for discovery](https://news.mit.edu/2026/nsf-renews-support-mit-led-ai-and-physics-institute-0604) | physics-engineering | 主要任务是物理机制、量子控制、机器人或工程应用，未形成直接面向数学研究的成果。 |
| [Using Large Language Model to Solve and Explain Physics Word Problems Approaching Human Level](https://arxiv.org/abs/2309.08182v2) | physics-engineering | 主要任务是物理机制、量子控制、机器人或工程应用，未形成直接面向数学研究的成果。 |
| [VeriLing: A Linguistic Measurement Framework with a Formally Verified Core](https://arxiv.org/abs/2612.08710) | vision-language | 主要任务是语言测量、语音生成、视觉感知或三维重建，几何和符号表示是应用工具。 |
| [Agentic Geometric Perception](https://arxiv.org/abs/2612.06322) | vision-language | 主要任务是语言测量、语音生成、视觉感知或三维重建，几何和符号表示是应用工具。 |
| [Pronunciation-Supervised Text-to-Speech for Irish (Gaeilge)](https://arxiv.org/abs/2610.38384) | vision-language | 主要任务是语言测量、语音生成、视觉感知或三维重建，几何和符号表示是应用工具。 |
| [GALA: Geometry-Aware Language Model for Controllable Object Arrangement](https://arxiv.org/abs/2610.28280) | vision-language | 主要任务是语言测量、语音生成、视觉感知或三维重建，几何和符号表示是应用工具。 |
| [CADForge: Agentic Single-View CAD Reconstruction with Explicit Geometry Reasoning](https://arxiv.org/abs/2610.04262) | vision-language | 主要任务是语言测量、语音生成、视觉感知或三维重建，几何和符号表示是应用工具。 |
| [DepthEvidence: Unifying Metric Depth Prediction and Geometric Reasoning in Multimodal Language Models](https://arxiv.org/abs/2609.31103) | vision-language | 主要任务是语言测量、语音生成、视觉感知或三维重建，几何和符号表示是应用工具。 |
| [NeuSOGA3D: A Neuro-Symbolic Framework for Explainable 3D Geometric Reconstruction](https://arxiv.org/abs/2609.20323) | vision-language | 主要任务是语言测量、语音生成、视觉感知或三维重建，几何和符号表示是应用工具。 |
| [Geometric Signatures of Conceptual Reorganization: A Counterfactual Embedding Framework for Detecting Scientific Revolutions](https://arxiv.org/abs/2609.14917) | vision-language | 主要任务是语言测量、语音生成、视觉感知或三维重建，几何和符号表示是应用工具。 |
| [How enabling two settings tripled our scores on the ARC-AGI-3 benchmark](https://openai.com/index/how-two-settings-tripled-our-arc-agi-3-scores/) | ai-infrastructure | 主要成果是通用模型推理、API、训练加速或环境仿真，未直接研究数学证明、求解或发现。 |
| [Migrating our Messages API to Rust](https://www.anthropic.com/research/migrating-api-to-rust) | ai-infrastructure | 主要成果是通用模型推理、API、训练加速或环境仿真，未直接研究数学证明、求解或发现。 |
| [LeanStream: A Speculate-and-Refine Streaming Framework for Efficient on-Device LLM Inference](https://arxiv.org/abs/2609.03079v2) | ai-infrastructure | 主要成果是通用模型推理、API、训练加速或环境仿真，未直接研究数学证明、求解或发现。 |
| [LeanGRPO: Eliminating Redundant Recomputation in Diffusion RL](https://arxiv.org/abs/2609.03528) | ai-infrastructure | 主要成果是通用模型推理、API、训练加速或环境仿真，未直接研究数学证明、求解或发现。 |
| [LeanStream: A Speculate-and-Refine Streaming Framework for Efficient on-Device LLM Inference](https://arxiv.org/abs/2609.03079) | ai-infrastructure | 主要成果是通用模型推理、API、训练加速或环境仿真，未直接研究数学证明、求解或发现。 |
| [LEAP: Lean Environment-Feedback via Adaptive Pruning for Code RL in GPU Kernel Generation](https://arxiv.org/abs/2608.01804v2) | ai-infrastructure | 主要成果是通用模型推理、API、训练加速或环境仿真，未直接研究数学证明、求解或发现。 |
| [SimWorld: An Open-ended Realistic Simulator for Autonomous Agents in Physical and Social Worlds](https://arxiv.org/abs/2512.01078v2) | ai-infrastructure | 主要成果是通用模型推理、API、训练加速或环境仿真，未直接研究数学证明、求解或发现。 |
| [Two Uncertainties Are Not One: Disagreement versus Decision-Risk in Cheap Structured Content Moderation](https://arxiv.org/abs/2610.33258v2) | recommendation-moderation | 主要成果是推荐、内容审核或公平性应用，不属于数学研究与数学能力评测。 |
| [Two Uncertainties Are Not One: Disagreement versus Decision-Risk in Cheap Structured Content Moderation](https://arxiv.org/abs/2610.33258) | recommendation-moderation | 主要成果是推荐、内容审核或公平性应用，不属于数学研究与数学能力评测。 |
| [Reasoning with Evidence, Not Merely Rationales: Verifiable Preference Proofs for LLM-Based Recommendation](https://arxiv.org/abs/2610.02968) | recommendation-moderation | 主要成果是推荐、内容审核或公平性应用，不属于数学研究与数学能力评测。 |
| [EviGraph: Proof-Carrying Selective Recommendation over Temporal Public-Service Knowledge Graphs](https://arxiv.org/abs/2610.00212) | recommendation-moderation | 主要成果是推荐、内容审核或公平性应用，不属于数学研究与数学能力评测。 |
| [The AR Fairness Metamodel: A Structured Framework for Fairness Measures](https://arxiv.org/abs/2609.19234) | recommendation-moderation | 主要成果是推荐、内容审核或公平性应用，不属于数学研究与数学能力评测。 |
| [Succinct Post-Quantum Zero-Knowledge Proofs of Floating-Point Language-Model Inference](https://arxiv.org/abs/2612.06368) | security-verifiable-computation | 核验对象是推理执行、支付、合约、身份或安全策略；密码学证明或应用安全验证不等于 AI 辅助数学研究。 |
| [Right Intent, Malicious Action: Intent-Bound Authorization for Model Context Protocol Tool Calls](https://arxiv.org/abs/2612.03586) | security-verifiable-computation | 核验对象是推理执行、支付、合约、身份或安全策略；密码学证明或应用安全验证不等于 AI 辅助数学研究。 |
| [Werracle v2.0: Constant-Storage EVM Procedural Oracles, Multi-Chain OEV Surveillance, and Formally Verified Liquidation Models](https://arxiv.org/abs/2609.30719v2) | security-verifiable-computation | 核验对象是推理执行、支付、合约、身份或安全策略；密码学证明或应用安全验证不等于 AI 辅助数学研究。 |
| [zk-Sable: Per-Client Zero-Knowledge Proofs of Batched, Bit-Exact LLM Inference with Open Weights](https://arxiv.org/abs/2612.01392) | security-verifiable-computation | 核验对象是推理执行、支付、合约、身份或安全策略；密码学证明或应用安全验证不等于 AI 辅助数学研究。 |
| [TrustBound: Mechanized Completeness for Payment Epochs Initiated by AI Agents](https://arxiv.org/abs/2611.19551v3) | security-verifiable-computation | 核验对象是推理执行、支付、合约、身份或安全策略；密码学证明或应用安全验证不等于 AI 辅助数学研究。 |
| [Ziv Meets Sumcheck: Zero-Knowledge Proofs of Floating-Point LLM Inference](https://arxiv.org/abs/2611.29188) | security-verifiable-computation | 核验对象是推理执行、支付、合约、身份或安全策略；密码学证明或应用安全验证不等于 AI 辅助数学研究。 |
| [Detectable Epistemic Attack Layers: A Coverage Theorem and Standardized Harness for Conversation-History Integrity](https://arxiv.org/abs/2611.29449) | security-verifiable-computation | 核验对象是推理执行、支付、合约、身份或安全策略；密码学证明或应用安全验证不等于 AI 辅助数学研究。 |
| [Coherence by Construction: Synthesizing CTI Knowledge Graphs and the Formal Limits of Coherence Validation](https://arxiv.org/abs/2611.26717) | security-verifiable-computation | 核验对象是推理执行、支付、合约、身份或安全策略；密码学证明或应用安全验证不等于 AI 辅助数学研究。 |
| [TrustBound: Mechanized Completeness for Payment Epochs Initiated by AI Agents](https://arxiv.org/abs/2611.19551) | security-verifiable-computation | 核验对象是推理执行、支付、合约、身份或安全策略；密码学证明或应用安全验证不等于 AI 辅助数学研究。 |
| [PCM: A Proof-Carrying Message Protocol for Verifiable Multi-Agent Communication](https://arxiv.org/abs/2610.39109) | security-verifiable-computation | 核验对象是推理执行、支付、合约、身份或安全策略；密码学证明或应用安全验证不等于 AI 辅助数学研究。 |
| [Proof-of-Agentness: Towards Verifying Agents on the Web](https://arxiv.org/abs/2610.35288) | security-verifiable-computation | 核验对象是推理执行、支付、合约、身份或安全策略；密码学证明或应用安全验证不等于 AI 辅助数学研究。 |
| [PerMIT: Securing Persistent Memory for LLM Agents via Machine-Checked Integrity Theorems and Scalable Community Trust](https://arxiv.org/abs/2610.28987) | security-verifiable-computation | 核验对象是推理执行、支付、合约、身份或安全策略；密码学证明或应用安全验证不等于 AI 辅助数学研究。 |
| [Proof-Carrying Contracts: Commitments AI Agents Cannot Break](https://arxiv.org/abs/2610.28484) | security-verifiable-computation | 核验对象是推理执行、支付、合约、身份或安全策略；密码学证明或应用安全验证不等于 AI 辅助数学研究。 |
| [Verifying deployed bytecode against executable EVM semantics, with exact gas and no added axioms](https://arxiv.org/abs/2610.19764) | security-verifiable-computation | 核验对象是推理执行、支付、合约、身份或安全策略；密码学证明或应用安全验证不等于 AI 辅助数学研究。 |
| [Characterizing Statistical Separability in TP-CRIV for Probabilistic AI Models](https://arxiv.org/abs/2610.11163v2) | security-verifiable-computation | 核验对象是推理执行、支付、合约、身份或安全策略；密码学证明或应用安全验证不等于 AI 辅助数学研究。 |
| [zkLLMPoT: Efficient Zero Knowledge Proof of Training for Large Language Models](https://arxiv.org/abs/2610.08258) | security-verifiable-computation | 核验对象是推理执行、支付、合约、身份或安全策略；密码学证明或应用安全验证不等于 AI 辅助数学研究。 |
| [Proof-Gated Signing: Solver-Checked Transaction Guards that Hold Under State Drift for Onchain AI Agents](https://arxiv.org/abs/2610.00354) | security-verifiable-computation | 核验对象是推理执行、支付、合约、身份或安全策略；密码学证明或应用安全验证不等于 AI 辅助数学研究。 |
| [Authenticated Workflows: A Systems Approach to Protecting Agentic AI](https://arxiv.org/abs/2602.10465) | security-verifiable-computation | 核验对象是推理执行、支付、合约、身份或安全策略；密码学证明或应用安全验证不等于 AI 辅助数学研究。 |
