import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type {
  BuildCalcSummary,
  CalcDelta,
  GameId,
  ItemDiffResult,
  ModSimulateResult,
  TreeScanResult,
  TreeScanSortBy
} from './types.js';
import type { PobWorkerPool } from './worker-pool.js';

function okResult(text: string, structured: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text }],
    structuredContent: structured
  };
}

function errResult(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [{ type: 'text' as const, text: message }],
    structuredContent: { ok: false, error: message }
  };
}

function fmtSigned(n: number | null | undefined, suffix = ''): string {
  if (n == null || Number.isNaN(n)) return '0' + suffix;
  const rounded = Math.round(n * 100) / 100;
  return `${rounded >= 0 ? '+' : ''}${rounded}${suffix}`;
}

function formatSummaryText(s: BuildCalcSummary): string {
  const m = s.metrics;
  const r = m.resistances;
  const d = m.defence;
  const lines = [
    `[PoB ${s.game.toUpperCase()} v${s.pobVersion}] ${s.buildName || '未命名'} (Lv.${s.characterLevel ?? '?'} ${s.ascendancyName || s.className || ''})`,
    `主技能：${s.mainSkill ?? '未知'} | 核心 DPS (${m.primaryDpsSource})：${m.primaryDps.toLocaleString()}${m.offence.minion ? `（召唤物 Combined=${m.offence.minion.combinedDps.toLocaleString()}, Hit=${m.offence.minion.totalDps.toLocaleString()}, DoT=${m.offence.minion.totalDotDps.toLocaleString()}）` : ''}`,
    `生存：血量 ${d.life} / ES ${d.energyShield} / 护甲 ${d.armour} / 闪避 ${d.evasion} | 总 EHP ${d.totalEhp.toLocaleString()}`,
    `最大承伤(MaxHit)：物理 ${d.physMaxHit.toLocaleString()} / 火 ${d.fireMaxHit.toLocaleString()} / 冰 ${d.coldMaxHit.toLocaleString()} / 雷 ${d.lightningMaxHit.toLocaleString()} / 混沌 ${d.chaosMaxHit.toLocaleString()}`,
    `抗性(面板/上限/总计)：火 ${r.fire}/${r.fireMax}(总${r.fireTotal ?? '?'}) · 冰 ${r.cold}/${r.coldMax}(总${r.coldTotal ?? '?'}) · 雷 ${r.lightning}/${r.lightningMax}(总${r.lightningTotal ?? '?'}) · 混沌 ${r.chaos}/${r.chaosMax}(总${r.chaosTotal ?? '?'})`,
    `格挡/法格/压制：${d.blockChance}% / ${d.spellBlockChance}% / ${d.spellSuppressionChance}% | 属性 力量${m.attributes.str} 敏捷${m.attributes.dex} 智慧${m.attributes.int}`
  ];
  return lines.join('\n');
}

function formatDeltaLine(delta: CalcDelta): string {
  const parts: string[] = [
    `ΔDPS ${fmtSigned(delta.primaryDps)} (${fmtSigned(delta.primaryDpsPct, '%')})`,
    `ΔEHP ${fmtSigned(delta.totalEhp)} (${fmtSigned(delta.totalEhpPct, '%')})`,
    `ΔPhysMaxHit ${fmtSigned(delta.physMaxHit)}`,
    `ΔLife ${fmtSigned(delta.life)}`
  ];
  const resChanges: string[] = [];
  if (delta.fireResist !== 0 || delta.fireResistTotal !== 0) {
    resChanges.push(`火${fmtSigned(delta.fireResist)}(总${fmtSigned(delta.fireResistTotal)})`);
  }
  if (delta.coldResist !== 0 || delta.coldResistTotal !== 0) {
    resChanges.push(`冰${fmtSigned(delta.coldResist)}(总${fmtSigned(delta.coldResistTotal)})`);
  }
  if (delta.lightningResist !== 0 || delta.lightningResistTotal !== 0) {
    resChanges.push(`雷${fmtSigned(delta.lightningResist)}(总${fmtSigned(delta.lightningResistTotal)})`);
  }
  if (delta.chaosResist !== 0 || delta.chaosResistTotal !== 0) {
    resChanges.push(`混${fmtSigned(delta.chaosResist)}(总${fmtSigned(delta.chaosResistTotal)})`);
  }
  if (resChanges.length > 0) {
    parts.push(`Δ抗性 ${resChanges.join(' ')}`);
  }
  return parts.join(' | ');
}

function formatDiffText(res: ItemDiffResult): string {
  return [
    `[PoB ${res.game.toUpperCase()} 替换模拟] 槽位 ${res.slotName} (${res.calcMs}ms)`,
    `原装备：${res.replacedItem?.name ?? '空'} -> 候选：${res.candidateItem.name}`,
    formatDeltaLine(res.delta),
    `替换后抗性：火 ${res.after.resistances.fire} / 冰 ${res.after.resistances.cold} / 雷 ${res.after.resistances.lightning} / 混 ${res.after.resistances.chaos}`
  ].join('\n');
}

function formatSimModText(res: ModSimulateResult): string {
  return [
    `[PoB ${res.game.toUpperCase()} 改词模拟] 槽位 ${res.slotName} · ${res.originalItem.name} (${res.calcMs}ms)`,
    formatDeltaLine(res.delta),
    `改词后抗性：火 ${res.after.resistances.fire}(总${res.after.resistances.fireTotal ?? '?'}) / 冰 ${res.after.resistances.cold}(总${res.after.resistances.coldTotal ?? '?'}) / 雷 ${res.after.resistances.lightning}(总${res.after.resistances.lightningTotal ?? '?'}) / 混 ${res.after.resistances.chaos}(总${res.after.resistances.chaosTotal ?? '?'})`
  ].join('\n');
}

function formatTreeScanText(res: TreeScanResult): string {
  const lines: string[] = [
    `[PoB ${res.game.toUpperCase()} 天赋路线扫描] ${res.buildName || '未命名'} (Lv.${res.characterLevel ?? '?'} | 已点 ${res.treeMeta.allocatedCount} 点 | 扫描 ${res.treeMeta.evaluatedCount} 项 | ${res.calcMs}ms)`,
    `排序偏好：${res.sortBy} | 步数上限：≤${res.maxDist} 点 | 译名源：${res.translationSource ?? 'en'}`
  ];

  if (res.topAddNodes.length > 0) {
    lines.push('\n## 附近推荐加点（按单点收益排序）');
    for (const [idx, n] of res.topAddNodes.slice(0, 8).entries()) {
      const label = n.nameCn !== n.nameEn ? `${n.nameCn} (${n.nameEn})` : n.nameEn;
      const pathStr = n.path.map((p) => p.nameCn || p.nameEn).join(' → ');
      const maxResParts: string[] = [];
      if (n.maxResDelta.fire) maxResParts.push(`火上限+${n.maxResDelta.fire}%`);
      if (n.maxResDelta.cold) maxResParts.push(`冰上限+${n.maxResDelta.cold}%`);
      if (n.maxResDelta.lightning) maxResParts.push(`雷上限+${n.maxResDelta.lightning}%`);
      if (n.maxResDelta.chaos) maxResParts.push(`混上限+${n.maxResDelta.chaos}%`);
      const maxResSuffix = maxResParts.length ? ` | ${maxResParts.join(' ')}` : '';
      lines.push(
        `${idx + 1}. 【${label}】(${n.points}点 | 路径: ${pathStr})：${formatDeltaLine(n.delta)}${maxResSuffix} [单点: DPS ${fmtSigned(n.perPoint.dpsPct, '%')} / EHP ${fmtSigned(n.perPoint.ehpPct, '%')}]`
      );
    }
  }

  if (res.lowValueAllocated.length > 0) {
    lines.push('\n## 已点低效/死胡同节点（可安全退点参考）');
    for (const [idx, r] of res.lowValueAllocated.slice(0, 6).entries()) {
      const stubNodes = r.nodes.map((x) => x.nameCn || x.nameEn).join(' + ');
      const warn = [r.breaksAttrReq ? '⚠断属性需求' : null, r.breaksResCap ? '⚠掉抗上限' : null]
        .filter(Boolean)
        .join(' ');
      const tag = r.isDeadEndStub ? '[半截/死胡同]' : '[叶子大点]';
      lines.push(
        `${idx + 1}. ${tag} ${stubNodes} (可退 ${r.refundPoints} 点)${warn ? ` ${warn}` : ''}：${formatDeltaLine(r.delta)}`
      );
    }
  }

  if (res.utilityMasteries.length > 0) {
    lines.push('\n## 附近高价值机制专精');
    for (const m of res.utilityMasteries.slice(0, 5)) {
      const mLabel = m.nameCn !== m.nameEn ? `${m.nameCn} (${m.nameEn})` : m.nameEn;
      const statLine = (m.statsCn[0] ?? m.statsEn[0] ?? '').replace(/\n/g, ' / ');
      lines.push(`- ${mLabel} (${m.points}点)：${statLine}`);
    }
  }

  if (res.nearbySockets.length > 0) {
    lines.push('\n## 附近未点珠宝槽');
    for (const s of res.nearbySockets.slice(0, 4)) {
      const pathStr = s.path.map((p) => p.nameCn || p.nameEn).join(' → ');
      lines.push(`- ${s.nameCn} (${s.points}点)：${pathStr}`);
    }
  }

  return lines.join('\n');
}

const gameSchema = z.enum(['poe1', 'poe2']).default('poe1');

export function createPobCalcServer(pool: PobWorkerPool): McpServer {
  const server = new McpServer({
    name: 'pob-calc-mcp',
    version: '0.1.0'
  });

  server.registerTool(
    'pob_status',
    {
      title: 'Check PoB1/PoB2 calculation worker status',
      description: 'Inspect local PoB1/PoB2 runtime availability, resident LuaJIT worker state, loaded build, and idle timeout.',
      inputSchema: {}
    },
    async () => {
      const status = pool.getStatus();
      const text = [
        `PoB1: ${status.poe1.available ? '可用' : '缺失'} | ${status.poe1.running ? `运行中 v${status.poe1.pobVersion} (Build=${status.poe1.loadedBuild ?? '未载入'})` : '未启动(懒加载)'} | ${status.poe1.pobRoot}`,
        `PoB2: ${status.poe2.available ? '可用' : '缺失'} | ${status.poe2.running ? `运行中 v${status.poe2.pobVersion} (Build=${status.poe2.loadedBuild ?? '未载入'})` : '未启动(懒加载)'} | ${status.poe2.pobRoot}`
      ].join('\n');
      return okResult(text, status as unknown as Record<string, unknown>);
    }
  );

  server.registerTool(
    'pob_load_build',
    {
      title: 'Load and calculate a PoB XML build',
      description:
        'Load a Path of Building XML build (from local file path or raw XML text) into the persistent PoB1/PoB2 LuaJIT worker and return exact calculated DPS, EHP, MaxHit, resistances, and equipped slots.',
      inputSchema: {
        game: gameSchema,
        xmlPath: z.string().optional().describe('Absolute path to local PoB .xml file'),
        xmlText: z.string().optional().describe('Raw PoB XML content string'),
        name: z.string().optional().describe('Optional display name for the build'),
        configInputs: z
          .record(z.union([z.boolean(), z.number(), z.string()]))
          .optional()
          .describe('Optional PoB Config tab input overrides (e.g. { useFlasks: true, multiplierWitheredStackCount: 15 })'),
        customMods: z
          .array(z.string())
          .optional()
          .describe('Optional PoB Custom Modifiers lines (e.g. spectre/AG/wicker buffs or custom combat assumptions)'),
        forceReload: z.boolean().optional().describe('Bypass mtime/hash cache and force PoB XML reload')
      }
    },
    async (args) => {
      try {
        const summary = await pool.loadBuild({
          game: args.game as GameId,
          xmlPath: args.xmlPath,
          xmlText: args.xmlText,
          name: args.name,
          configInputs: args.configInputs,
          customMods: args.customMods,
          forceReload: args.forceReload
        });
        return okResult(formatSummaryText(summary), summary as unknown as Record<string, unknown>);
      } catch (error) {
        return errResult(error);
      }
    }
  );

  server.registerTool(
    'pob_calc_summary',
    {
      title: 'Get current loaded PoB build summary',
      description: 'Return exact calculated metrics for the build currently resident in the PoB1 or PoB2 worker.',
      inputSchema: {
        game: gameSchema
      }
    },
    async (args) => {
      try {
        const summary = await pool.getSummary(args.game as GameId);
        return okResult(formatSummaryText(summary), summary as unknown as Record<string, unknown>);
      } catch (error) {
        return errResult(error);
      }
    }
  );

  server.registerTool(
    'pob_diff_item',
    {
      title: 'Simulate equipping a candidate item in PoB',
      description:
        'Zero-mutation item hot-swap using PoB native GetMiscCalculator(). Computes exact ΔDPS, ΔEHP, ΔMaxHit, ΔResistances, and ΔAttributes for a candidate PoB-formatted English item text.',
      inputSchema: {
        game: gameSchema,
        xmlPath: z.string().optional().describe('Optional PoB XML path to ensure loaded first'),
        xmlText: z.string().optional().describe('Optional PoB XML text to ensure loaded first'),
        slotName: z.string().optional().describe('Target slot (e.g. "Ring 1", "Ring 2", "Gloves", "Belt Abyssal Socket 1"). Omit to auto-detect.'),
        itemText: z.string().min(5).describe('PoB/in-game English item text to simulate')
      }
    },
    async (args) => {
      try {
        const res = await pool.diffItem({
          game: args.game as GameId,
          xmlPath: args.xmlPath,
          xmlText: args.xmlText,
          slotName: args.slotName,
          itemText: args.itemText
        });
        return okResult(formatDiffText(res), res as unknown as Record<string, unknown>);
      } catch (error) {
        return errResult(error);
      }
    }
  );

  server.registerTool(
    'pob_diff_batch',
    {
      title: 'Batch evaluate and rank candidate items in PoB',
      description:
        'Evaluate multiple candidate items in one persistent worker call (~10ms per item) and sort by exact ΔDPS, ΔEHP, ΔPhysMaxHit, ΔChaosResist, or ΔLife. Keeps original listing currency without fabricating exchange rates.',
      inputSchema: {
        game: gameSchema,
        xmlPath: z.string().optional(),
        xmlText: z.string().optional(),
        slotName: z.string().optional(),
        sortBy: z.enum(['primaryDps', 'totalEhp', 'physMaxHit', 'chaosResist', 'life']).default('primaryDps'),
        items: z
          .array(
            z.object({
              id: z.string().optional(),
              label: z.string().optional(),
              slotName: z.string().optional(),
              itemText: z.string().min(5),
              price: z.number().nullable().optional(),
              currency: z.string().nullable().optional()
            })
          )
          .min(1)
          .max(50)
      }
    },
    async (args) => {
      try {
        const res = await pool.diffBatch({
          game: args.game as GameId,
          xmlPath: args.xmlPath,
          xmlText: args.xmlText,
          slotName: args.slotName,
          sortBy: args.sortBy,
          items: args.items
        });
        const lines = [
          `[PoB ${res.game.toUpperCase()} 批量评估] 共 ${res.count} 件 · 按 ${res.sortBy} 排序 (${res.calcMs}ms)`
        ];
        for (const [i, item] of res.results.entries()) {
          const priceStr = item.price != null ? ` [${item.price} ${item.currency ?? ''}]`.trim() : '';
          if (item.ok && item.delta) {
            lines.push(`${i + 1}. ${item.label}${priceStr} (${item.slotName}): ${formatDeltaLine(item.delta)}`);
          } else {
            lines.push(`${i + 1}. ${item.label}${priceStr}: 失败 - ${item.error}`);
          }
        }
        return okResult(lines.join('\n'), res as unknown as Record<string, unknown>);
      } catch (error) {
        return errResult(error);
      }
    }
  );

  server.registerTool(
    'pob_simulate_mod',
    {
      title: 'Simulate adding/replacing mods or quality on an equipped slot',
      description:
        'Take an already equipped item in the loaded PoB build, add/replace English mod lines or adjust quality (e.g. bench craft, eldritch implicit, catalyst), and return exact ΔDPS / ΔEHP / ΔResistances.',
      inputSchema: {
        game: gameSchema,
        xmlPath: z.string().optional(),
        xmlText: z.string().optional(),
        slotName: z.string().min(1).describe('Equipped slot name (e.g. "Ring 1", "Gloves", "Helmet")'),
        addMods: z.array(z.string()).optional().describe('Mod lines to append to the item'),
        replaceMods: z
          .array(z.object({ match: z.string(), with: z.string() }))
          .optional()
          .describe('Literal substring replacements inside item raw text'),
        quality: z.number().int().min(0).max(30).optional().describe('Override item Quality value')
      }
    },
    async (args) => {
      try {
        const res = await pool.simulateMod({
          game: args.game as GameId,
          xmlPath: args.xmlPath,
          xmlText: args.xmlText,
          slotName: args.slotName,
          addMods: args.addMods,
          replaceMods: args.replaceMods,
          quality: args.quality
        });
        return okResult(formatSimModText(res), res as unknown as Record<string, unknown>);
      } catch (error) {
        return errResult(error);
      }
    }
  );

  server.registerTool(
    'pob_get_slot_raw',
    {
      title: 'Inspect raw PoB text of an equipped item slot',
      description: 'Read the raw PoB text of an equipped item from the loaded build (useful before calling pob_simulate_mod).',
      inputSchema: {
        game: gameSchema,
        slotName: z.string().min(1)
      }
    },
    async (args) => {
      try {
        const res = await pool.getSlotRaw(args.game as GameId, args.slotName);
        return okResult(
          res.equipped ? `${res.slotName}: ${res.name}\n\n${res.raw ?? ''}` : `${res.slotName}: 空槽位`,
          res as unknown as Record<string, unknown>
        );
      } catch (error) {
        return errResult(error);
      }
    }
  );

  server.registerTool(
    'pob_scan_tree',
    {
      title: 'Scan nearby passive tree nodes & low-value allocated stubs via PoB',
      description:
        'Use PoB native passive graph (path/pathDist/depends) and GetMiscCalculator() to evaluate nearby unallocated Notables, Keystones, Masteries, Jewel Sockets, and removable low-value allocated stubs. Automatically maps node names and stats to official Simplified Chinese (PoeCharm zh-rCN).',
      inputSchema: {
        game: gameSchema,
        xmlPath: z.string().optional().describe('Optional PoB XML path to ensure loaded first'),
        xmlText: z.string().optional().describe('Optional PoB XML text to ensure loaded first'),
        configInputs: z.record(z.union([z.boolean(), z.number(), z.string()])).optional(),
        customMods: z.array(z.string()).optional(),
        maxDist: z.number().int().min(1).max(6).default(4).describe('Max point distance from current allocated tree (default 4)'),
        sortBy: z.enum(['balanced', 'dps', 'ehp', 'survival', 'physMaxHit', 'life']).default('balanced'),
        topK: z.number().int().min(3).max(30).default(12),
        includeSmall: z.boolean().default(false),
        includeLowValueAllocated: z.boolean().default(true)
      }
    },
    async (args) => {
      try {
        const res = await pool.scanTree({
          game: args.game as GameId,
          xmlPath: args.xmlPath,
          xmlText: args.xmlText,
          configInputs: args.configInputs,
          customMods: args.customMods,
          maxDist: args.maxDist,
          sortBy: args.sortBy as TreeScanSortBy,
          topK: args.topK,
          includeSmall: args.includeSmall,
          includeLowValueAllocated: args.includeLowValueAllocated
        });
        return okResult(formatTreeScanText(res), res as unknown as Record<string, unknown>);
      } catch (error) {
        return errResult(error);
      }
    }
  );

  server.registerTool(
    'pob_derive_cluster_nodes',
    {
      title: 'Derive cluster-jewel node ids PoB assigns',
      description:
        'Cluster-jewel passives live at dynamic ids (65536 + a per-instance hash PoB computes while building the cluster ' +
        'subgraphs); a hand-built XML cannot express them, so exported builds lose every cluster notable. This loads the ' +
        'build (xmlPath/xmlText), lets PoB rebuild the cluster graphs, and returns the ids it assigned (all >= 65536). ' +
        'Persist them into <Spec nodes> (see poe-character-mcp extraTreeNodes) to keep cluster passives allocated.',
      inputSchema: {
        game: gameSchema,
        xmlPath: z.string().optional().describe('PoB XML path to load first'),
        xmlText: z.string().optional().describe('PoB XML text to load first'),
        hashesEx: z
          .array(z.number().int())
          .optional()
          .describe("Character API's hashes_ex (relative cluster ids); optional, only fed to spec.extended_hashes"),
        passivesJson: z
          .string()
          .optional()
          .describe(
            "Optional character passives payload (hashes / hashes_ex / mastery_effects / jewel_data). When given, PoB's own " +
              'ImportPassiveTreeAndJewels runs first — the only code path that turns relative cluster ids into the dynamic node ids.'
          ),
        className: z.string().optional().describe('Character class name for the import (e.g. Necromancer)'),
        league: z.string().optional().describe('League name for the import (any string without "Ruthless")'),
        level: z.number().int().optional().describe('Character level for the import')
      }
    },
    async (args) => {
      try {
        const res = await pool.deriveClusterNodes({
          game: args.game as GameId,
          xmlPath: args.xmlPath,
          xmlText: args.xmlText,
          hashesEx: args.hashesEx,
          passivesJson: args.passivesJson,
          className: args.className,
          league: args.league,
          level: args.level
        });
        const lines = [
          `cluster sockets: ${res.subgraphSockets.length} | ids ${res.nodeIds.length} | allocated ${res.allocatedIds.length}`,
          `nodeIds: ${res.nodeIds.join(', ') || '(none)'}`,
          `allocatedIds: ${res.allocatedIds.join(', ') || '(none)'}`
        ];
        for (const socket of res.subgraphSockets) {
          lines.push(
            `socket ${socket.socketId}: ` +
              socket.nodes.map((n) => `${n.id}${n.name ? `:${n.name}` : ''}`).join(', ')
          );
        }
        return okResult(lines.join('\n'), res as unknown as Record<string, unknown>);
      } catch (error) {
        return errResult(error);
      }
    }
  );

  return server;
}
