# pob-calc-mcp 需求规格书（DevDocs 01）

## 项目背景
`pob-calc-mcp` 是 PoE Build Copilot 架构（Phase 2 / ADR-01 & ADR-02）中的独立本地真实计算引擎 MCP 服务。它直接挂载本地 Path of Building（PoB1 与 PoB2）源码树与原生 `runtime/lua51.dll`（LuaJIT 2.1 x64），通过常驻 NDJSON Worker 提供毫秒级真实 `ΔDPS / ΔEHP / ΔMaxHit / Resistances` 模拟与装备替换评估，严禁人工估算 DPS/EHP。

## 功能点与验收标准

### F-001: 零 ABI 冲突的 PoB1 / PoB2 常驻 LuaJIT Worker 池
- **US-001**: 作为上层编排器（`poe-copilot`）或大模型，我需要按需启动 PoB1 / PoB2 Headless 引擎并保持常驻，避免每次请求重新冷启 6~10 秒。
- **AC-001**: 直接加载各 PoB 目录自带的 `runtime/lua51.dll`（与 `lzip.dll`/`re2.dll`/`lua-utf8.dll` 100% ABI 匹配），通过 NDJSON stdin/stdout 通信，PoB 启动日志全部隔离到 stderr。
- **AC-002**: 懒加载 + 并发上限严格为每游戏最多 1 个常驻进程（PoE1 与 PoE2 各自独立），闲置超时自动回收，崩溃后下次请求自动重建。

### F-002: Build XML 载入与全量指标计算 (`pob_load_build` / `pob_calc_summary`)
- **US-002**: 作为玩家，我需要载入本地 PoB XML（如 `sigua.xml`）或直接传入 XML 文本，立即拿到与客户端 PoB 一致的抗性、有效血量、最大承伤、格挡/压制、召唤物与本体 DPS。
- **AC-003**: 返回 `resistances`（含面板抗性、总抗性、溢出抗性、上限抗性）、`defence`（Life/ES/Armour/Evasion/EHP/4系+物理 MaxHit/Block/SpellBlock/Suppress）、`offence`（智能识别本体 DPS / 召唤物 `Minion.CombinedDPS` / `FullDPS`）以及已装备槽位列表。
- **AC-004**: 相同 XML（路径+mtime 或内容哈希未变）重复调用跳过重载，响应时间 < 50ms。

### F-003: 候选装备热替换与批量排行 (`pob_diff_item` / `pob_diff_batch`)
- **US-003**: 作为玩家，我想把市集搜到的 1 件或 10 件候选装备贴进 PoB 真实模拟替换，直接算出精确 `ΔDPS / ΔEHP / ΔMaxHit / ΔResist`。
- **AC-005**: 使用 PoB 原生 `build.calcsTab:GetMiscCalculator()` 做零污染无副作用计算，不破坏当前载入的 Build 状态；支持常见槽位别名（如 `Ring 1` / `LeftRing` / `Body Armour` / `Belt Abyssal Socket 1`）。
- **AC-006**: `pob_diff_batch` 单次 RPC 内复用同一 `calcFunc`，每件候选装备耗时 < 50ms，按指定指标（`dps` / `ehp` / `physMaxHit` / `chaosResist`）排序；保留原币种价格，不伪造汇率。

### F-004: 现有装备改词/工艺/催化剂模拟 (`pob_simulate_mod`)
- **US-004**: 作为玩家，我想测试给当前戒指打 20% 棱光催化剂、工艺台补一条混沌抗或换一条古灵基底词缀后，实际抗性与 EHP/DPS 的精确变化。
- **AC-007**: 基于当前槽位装备的 `raw` 文本追加或替换词缀行，通过 `calcFunc` 返回 `before / after / delta`。

### F-005: 标准 MCP 协议与跨平台脚本
- **US-005**: 作为 `poe-copilot` 上游 MCP 与独立工具，需同时提供 `content` 文本摘要与 `structuredContent` 结构化数据，并提供 Windows (`.ps1`) 与 Unix (`.sh`) 构建与自检脚本。
- **AC-008**: `pnpm build`、`pnpm test`、`pnpm run selftest` 全部通过，并通过 `sigua.xml` 实测校验抗性与 EHP。

### F-006: 天赋路线附近节点收益扫描与官方简中译名映射 (`pob_scan_tree`)
- **US-006**: 作为正在升级或调整天赋的玩家，我希望借助 PoB 原生计算引擎自动扫描当前天赋路线附近 1~4 步的可达大点/专精/珠宝孔以及已点的低效末梢节点，用国服官方简体中文译名展示精确单点收益对比，避免人工猜收益或瞎翻译节点名。
- **AC-009**: `pob_worker.lua` 复用 `build.spec.nodes`（`path` / `pathDist` / `depends`）与 `build.calcsTab:GetMiscCalculator()` 做零污染 `addNodes` / `removeNodes` 扫描，返回 `topAddNodes`（含总收益与单点均摊收益、完整路径节点、抗性/属性变化）、`masteryCandidates`（附近专精选项）与 `lowValueAllocated`（可安全退点的叶子/末梢节点，标记是否触发属性红字或抗性跌破上限）。
- **AC-010**: Node.js 层自动加载本地 PoeCharm 官方汉化表（`D:\PoeCharm\Data\Translate\zh-rCN\tree_dn.csv` + `tree_sd.csv`，支持 `POB_TRANSLATE_ZH_DIR` 覆盖），为每个节点与路径步骤补充 `nameCn`（游戏内可搜简中名）与 `statsCn`，保留 `nameEn` 备查，缺失时优雅回退英文。
