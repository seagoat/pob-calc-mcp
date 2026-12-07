# pob-calc-mcp

本地 Path of Building（PoB1 & PoB2）真实计算引擎 MCP 服务。直接加载本地 PoB 目录自带的 `runtime/lua51.dll`（100% ABI 一致），通过常驻 NDJSON LuaJIT Worker 提供精确的 `DPS / EHP / MaxHit / 抗性` 计算、候选装备热替换（零污染 `GetMiscCalculator()`）与改词/工艺模拟。

## 工具列表
- `pob_status`：查看 PoB1/PoB2 本地源码路径与常驻 Worker 状态
- `pob_load_build`：载入本地 XML 文件或 XML 文本并计算全量指标（支持路径+mtime/内容哈希缓存）
- `pob_calc_summary`：读取当前常驻 Build 指标
- `pob_diff_item`：候选装备热替换模拟，输出精确 `ΔDPS / ΔEHP / ΔMaxHit / Δ抗性`
- `pob_diff_batch`：批量评估多件市集候选装备并排序（原币种展示，绝不虚构汇率）
- `pob_simulate_mod`：模拟给已穿戴装备追加/替换词缀或调整品质
- `pob_get_slot_raw`：读取已穿戴槽位的 PoB 原始文本

## 快速构建与自检

Windows (PowerShell):
```powershell
.\scripts\build.ps1
.\scripts\selftest.ps1
```

Linux / macOS:
```bash
./scripts/build.sh
./scripts/selftest.sh
```

## 环境变量
- `POB1_ROOT`：本地 PoB1 源码目录（默认 `E:/worksrc/PathOfBuildingCommunity/PathOfBuilding`）
- `POB2_ROOT`：本地 PoB2 源码目录（默认 `E:/worksrc/PathOfBuildingCommunity/PathOfBuilding-PoE2`）
- `POB_PYTHON_EXE`：运行 `ctypes` 宿主的 Python 路径（默认 `python`）
- `POB_IDLE_TIMEOUT_MS`：Worker 闲置自动回收时间（默认 `600000` 即 10 分钟）
