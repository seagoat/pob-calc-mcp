import fs from 'node:fs';
import path from 'node:path';
import type { TreePathStep, TreeScanResult } from './types.js';

interface TreeDict {
  dnExact: Map<string, string>;
  dnLower: Map<string, string>;
  sdExact: Map<string, string>;
  sdLower: Map<string, string>;
  loadedDir: string | null;
  dnCount: number;
  sdCount: number;
}

const dictCache = new Map<string, TreeDict>();

function parseCsvRow(line: string): [string, string] | null {
  const fields: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === ',') {
      fields.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  fields.push(cur);
  if (fields.length < 2) return null;
  const en = fields[0].trim();
  const cn = fields[1].trim();
  if (!en || !cn) return null;
  return [en, cn];
}

function loadCsvIntoMaps(filePath: string, exact: Map<string, string>, lower: Map<string, string>): number {
  if (!fs.existsSync(filePath)) return 0;
  let text: string;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch {
    return 0;
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let count = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    if (!rawLine || !rawLine.trim()) continue;
    const pair = parseCsvRow(rawLine);
    if (!pair) continue;
    const [en, cn] = pair;
    if (!exact.has(en)) {
      exact.set(en, cn);
      count++;
    }
    const low = en.toLowerCase();
    if (!lower.has(low)) {
      lower.set(low, cn);
    }
  }
  return count;
}

export function loadTreeZhDict(translateDir?: string): TreeDict {
  const key = translateDir ? path.resolve(translateDir) : '__none__';
  const cached = dictCache.get(key);
  if (cached) return cached;

  const dnExact = new Map<string, string>();
  const dnLower = new Map<string, string>();
  const sdExact = new Map<string, string>();
  const sdLower = new Map<string, string>();

  let loadedDir: string | null = null;
  let dnCount = 0;
  let sdCount = 0;

  if (translateDir && fs.existsSync(translateDir)) {
    loadedDir = path.resolve(translateDir);
    dnCount += loadCsvIntoMaps(path.join(loadedDir, 'tree_dn.csv'), dnExact, dnLower);
    dnCount += loadCsvIntoMaps(path.join(loadedDir, 'Tree.csv'), dnExact, dnLower);
    sdCount += loadCsvIntoMaps(path.join(loadedDir, 'tree_sd.csv'), sdExact, sdLower);
    sdCount += loadCsvIntoMaps(path.join(loadedDir, 'passiveTree.csv'), sdExact, sdLower);
  }

  const dict: TreeDict = { dnExact, dnLower, sdExact, sdLower, loadedDir, dnCount, sdCount };
  dictCache.set(key, dict);
  return dict;
}

export function translateNodeName(nameEn: string, dict: TreeDict): string {
  const trimmed = (nameEn ?? '').trim();
  if (!trimmed) return '';
  return dict.dnExact.get(trimmed) ?? dict.dnLower.get(trimmed.toLowerCase()) ?? trimmed;
}

export function translateStatLine(statEn: string, dict: TreeDict): string {
  const trimmed = (statEn ?? '').trim();
  if (!trimmed) return '';
  const direct = dict.sdExact.get(trimmed) ?? dict.sdLower.get(trimmed.toLowerCase());
  if (direct) return direct;
  if (trimmed.includes('\n')) {
    return trimmed
      .split(/\r?\n/)
      .map((part) => {
        const p = part.trim();
        return dict.sdExact.get(p) ?? dict.sdLower.get(p.toLowerCase()) ?? p;
      })
      .join('\n');
  }
  return trimmed;
}

function asArray<T>(val: unknown): T[] {
  return Array.isArray(val) ? (val as T[]) : [];
}

function translateSteps(steps: unknown, dict: TreeDict): TreePathStep[] {
  return asArray<TreePathStep>(steps).map((s) => ({
    id: Number(s.id),
    nameEn: String(s.nameEn ?? ''),
    nameCn: translateNodeName(String(s.nameEn ?? ''), dict),
    type: String(s.type ?? 'Normal')
  }));
}

export function normalizeAndTranslateTreeScan(raw: Record<string, unknown>, translateDir?: string): TreeScanResult {
  const dict = loadTreeZhDict(translateDir);
  const res = raw as unknown as TreeScanResult;

  const topAddNodes = asArray<TreeScanResult['topAddNodes'][number]>(res.topAddNodes).map((n) => ({
    ...n,
    nameCn: translateNodeName(n.nameEn, dict),
    statsEn: asArray<string>(n.statsEn),
    statsCn: asArray<string>(n.statsEn).map((s) => translateStatLine(s, dict)),
    path: translateSteps(n.path, dict)
  }));

  const mapMastery = (m: TreeScanResult['topMasteries'][number]) => ({
    ...m,
    nameCn: translateNodeName(m.nameEn, dict),
    statsEn: asArray<string>(m.statsEn),
    statsCn: asArray<string>(m.statsEn).map((s) => translateStatLine(s, dict)),
    path: translateSteps(m.path, dict)
  });

  const topMasteries = asArray<TreeScanResult['topMasteries'][number]>(res.topMasteries).map(mapMastery);
  const utilityMasteries = asArray<TreeScanResult['utilityMasteries'][number]>(res.utilityMasteries).map(mapMastery);

  const nearbySockets = asArray<TreeScanResult['nearbySockets'][number]>(res.nearbySockets).map((s) => ({
    ...s,
    nameCn: translateNodeName(s.nameEn, dict),
    path: translateSteps(s.path, dict)
  }));

  const lowValueAllocated = asArray<TreeScanResult['lowValueAllocated'][number]>(res.lowValueAllocated).map((r) => ({
    ...r,
    nameCn: translateNodeName(r.nameEn, dict),
    statsEn: asArray<string>(r.statsEn),
    statsCn: asArray<string>(r.statsEn).map((s) => translateStatLine(s, dict)),
    nodes: translateSteps(r.nodes, dict)
  }));

  return {
    ...res,
    translationSource: dict.loadedDir
      ? `PoeCharm zh-rCN (${dict.dnCount} nodes / ${dict.sdCount} stats)`
      : 'en-fallback',
    topAddNodes,
    topMasteries,
    utilityMasteries,
    nearbySockets,
    lowValueAllocated
  };
}
