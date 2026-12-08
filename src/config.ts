import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

export interface PobCalcConfig {
  pob1Root: string;
  pob2Root: string;
  translateZhDir: string;
  translateZhDirPoe2: string;
  pythonExecutable: string;
  workerHostScript: string;
  workerLuaScript: string;
  bootTimeoutMs: number;
  requestTimeoutMs: number;
  idleTimeoutMs: number;
}

/**
 * Shared copilot config written by poe-copilot's `scripts/setup.mjs`:
 * `$POE_COPILOT_HOME/config.json` (default ~/.poe-copilot/config.json).
 * It is the only place a user has to point at their Path of Building install.
 */
function readHomeConfig(): Record<string, unknown> {
  const home = process.env.POE_COPILOT_HOME || path.join(os.homedir(), '.poe-copilot');
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function isHeadlessPobRoot(dir: string): boolean {
  const srcWrapper = path.join(dir, 'src', 'HeadlessWrapper.lua');
  const luaDll =
    process.platform === 'win32'
      ? path.join(dir, 'runtime', 'lua51.dll')
      : path.join(dir, 'runtime');
  return fs.existsSync(srcWrapper) && fs.existsSync(luaDll);
}

function firstExisting(candidates: Array<string | undefined>): string {
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return candidates.find((c): c is string => Boolean(c)) ?? '';
}

function firstValidPobRoot(candidates: Array<string | undefined>): string {
  for (const c of candidates) {
    if (c && isHeadlessPobRoot(c)) return c;
  }
  return firstExisting(candidates);
}

/**
 * The headless worker is driven by python + ctypes. Linux distros usually only ship
 * `python3` on PATH, so hardcoding `python` made the worker fail to spawn there.
 */
function defaultPython(): string {
  for (const candidate of ['python3', 'python']) {
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
    if (!probe.error && probe.status === 0) return candidate;
  }
  return 'python3';
}

export function loadConfig(): PobCalcConfig {
  const home = readHomeConfig();
  const homePob = typeof home.pobDir === 'string' ? home.pobDir : undefined;
  const homePob2 = typeof home.pob2Dir === 'string' ? home.pob2Dir : undefined;
  const homeTranslate = typeof home.translateZhDir === 'string' ? home.translateZhDir : undefined;

  const pob1Root = firstValidPobRoot([
    process.env.POB1_ROOT,
    process.env.POB_DIR,
    homePob,
    // Where scripts/install-pob.mjs puts the auto-installed release source.
    path.join(os.homedir(), '.poe-copilot', 'pob', 'poe1'),
    // Legacy manual installs.
    'D:/PoeCharm/PathOfBuildingCommunity-Portable',
    path.join(os.homedir(), 'PoeCharm/PathOfBuildingCommunity-Portable')
  ]);
  const pob2Root = firstValidPobRoot([
    process.env.POB2_ROOT,
    process.env.POB2_DIR,
    homePob2,
    path.join(os.homedir(), '.poe-copilot', 'pob', 'poe2')
  ]);
  const translateZhDir = firstExisting([
    process.env.POB_TRANSLATE_ZH_DIR,
    homeTranslate,
    homePob ? path.join(homePob, 'Data', 'Translate', 'zh-rCN') : undefined,
    path.join(os.homedir(), '.poe-copilot', 'translate', 'zh-rCN'),
    'D:/PoeCharm/Data/Translate/zh-rCN'
  ]);
  const translateZhDirPoe2 = firstExisting([
    process.env.POB2_TRANSLATE_ZH_DIR,
    path.join(os.homedir(), '.poe-copilot', 'translate', 'zh-rCN'),
    translateZhDir
  ]);
  const pythonExecutable = process.env.POB_PYTHON_EXE || defaultPython();
  const bootTimeoutMs = Number(process.env.POB_BOOT_TIMEOUT_MS) || 35_000;
  const requestTimeoutMs = Number(process.env.POB_REQUEST_TIMEOUT_MS) || 30_000;
  const idleTimeoutMs = Number(process.env.POB_IDLE_TIMEOUT_MS) || 10 * 60 * 1000;

  return {
    pob1Root,
    pob2Root,
    translateZhDir,
    translateZhDirPoe2,
    pythonExecutable,
    workerHostScript: path.join(REPO_ROOT, 'runtime', 'pob_worker_host.py'),
    workerLuaScript: path.join(REPO_ROOT, 'runtime', 'pob_worker.lua'),
    bootTimeoutMs,
    requestTimeoutMs,
    idleTimeoutMs
  };
}
