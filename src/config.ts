import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

export interface PobCalcConfig {
  pob1Root: string;
  pob2Root: string;
  translateZhDir: string;
  pythonExecutable: string;
  workerHostScript: string;
  workerLuaScript: string;
  bootTimeoutMs: number;
  requestTimeoutMs: number;
  idleTimeoutMs: number;
}

function firstExisting(candidates: Array<string | undefined>): string {
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return candidates.find((c): c is string => Boolean(c)) ?? '';
}

export function loadConfig(): PobCalcConfig {
  const pob1Root = firstExisting([
    process.env.POB1_ROOT,
    'E:/worksrc/PathOfBuildingCommunity/PathOfBuilding',
    'D:/PoeCharm/PathOfBuildingCommunity-Portable'
  ]);
  const pob2Root = firstExisting([
    process.env.POB2_ROOT,
    'E:/worksrc/PathOfBuildingCommunity/PathOfBuilding-PoE2'
  ]);
  const translateZhDir = firstExisting([
    process.env.POB_TRANSLATE_ZH_DIR,
    'D:/PoeCharm/Data/Translate/zh-rCN'
  ]);
  const pythonExecutable = process.env.POB_PYTHON_EXE || 'python';
  const bootTimeoutMs = Number(process.env.POB_BOOT_TIMEOUT_MS) || 35_000;
  const requestTimeoutMs = Number(process.env.POB_REQUEST_TIMEOUT_MS) || 30_000;
  const idleTimeoutMs = Number(process.env.POB_IDLE_TIMEOUT_MS) || 10 * 60 * 1000;

  return {
    pob1Root,
    pob2Root,
    translateZhDir,
    pythonExecutable,
    workerHostScript: path.join(REPO_ROOT, 'runtime', 'pob_worker_host.py'),
    workerLuaScript: path.join(REPO_ROOT, 'runtime', 'pob_worker.lua'),
    bootTimeoutMs,
    requestTimeoutMs,
    idleTimeoutMs
  };
}
