import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type { PobCalcConfig } from './config.js';
import type {
  BatchDiffResult,
  BuildCalcSummary,
  GameId,
  ItemDiffResult,
  ModSimulateResult,
  PobPoolStatus,
  TreeScanResult,
  TreeScanSortBy,
  WorkerGameStatus
} from './types.js';
import { normalizeAndTranslateTreeScan } from './tree-translate.js';

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

class PersistentPobWorker {
  readonly game: GameId;
  readonly pobRoot: string;
  private readonly cfg: PobCalcConfig;

  private proc: ChildProcessWithoutNullStreams | null = null;
  private rl: readline.Interface | null = null;
  private starting: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private pending = new Map<string, PendingRpc>();
  private nextId = 1;
  private idleTimer: NodeJS.Timeout | null = null;
  private stderrTail: string[] = [];

  pobVersion: string | null = null;
  bootMs: number | null = null;
  loadedCacheKey: string | null = null;
  loadedSummary: BuildCalcSummary | null = null;
  lastUsedAt: number | null = null;
  lastError: string | null = null;

  constructor(game: GameId, pobRoot: string, cfg: PobCalcConfig) {
    this.game = game;
    this.pobRoot = pobRoot;
    this.cfg = cfg;
  }

  isAvailable(): boolean {
    if (!this.pobRoot) return false;
    const srcWrapper = path.join(this.pobRoot, 'src', 'HeadlessWrapper.lua');
    const luaDll =
      process.platform === 'win32'
        ? path.join(this.pobRoot, 'runtime', 'lua51.dll')
        : path.join(this.pobRoot, 'runtime');
    return fs.existsSync(srcWrapper) && fs.existsSync(luaDll);
  }

  isRunning(): boolean {
    return this.proc !== null && !this.proc.killed && this.proc.exitCode === null;
  }

  getStatus(): WorkerGameStatus {
    return {
      game: this.game,
      pobRoot: this.pobRoot,
      available: this.isAvailable(),
      running: this.isRunning(),
      pobVersion: this.pobVersion,
      bootMs: this.bootMs,
      loadedBuild: this.loadedSummary?.buildName ?? null,
      loadedXmlPath: this.loadedSummary?.xmlPath ?? null,
      lastUsedAt: this.lastUsedAt ? new Date(this.lastUsedAt).toISOString() : null,
      error: this.lastError
    };
  }

  private bumpIdleTimer() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.cfg.idleTimeoutMs > 0) {
      this.idleTimer = setTimeout(() => {
        void this.shutdown();
      }, this.cfg.idleTimeoutMs);
      this.idleTimer.unref();
    }
  }

  private async ensureStarted(): Promise<void> {
    if (this.isRunning()) {
      this.bumpIdleTimer();
      return;
    }
    if (this.starting) return this.starting;

    if (!this.isAvailable()) {
      throw new Error(`PoB runtime unavailable for ${this.game} at ${this.pobRoot}`);
    }

    this.starting = new Promise<void>((resolve, reject) => {
      this.stderrTail = [];
      this.lastError = null;
      this.loadedCacheKey = null;
      this.loadedSummary = null;

      const child = spawn(
        this.cfg.pythonExecutable,
        ['-u', this.cfg.workerHostScript, this.pobRoot, this.cfg.workerLuaScript, this.game],
        {
          stdio: ['pipe', 'pipe', 'pipe'],
          env: { ...process.env }
        }
      );

      let settled = false;
      const bootTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.lastError = `PoB ${this.game} worker boot timed out after ${this.cfg.bootTimeoutMs}ms`;
          child.kill();
          reject(new Error(this.lastError));
        }
      }, this.cfg.bootTimeoutMs);

      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk: string) => {
        for (const line of chunk.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          this.stderrTail.push(trimmed);
          if (this.stderrTail.length > 40) this.stderrTail.shift();
        }
      });

      const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      this.rl = rl;
      this.proc = child;

      rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(trimmed) as Record<string, unknown>;
        } catch {
          this.stderrTail.push(`[non-json stdout] ${trimmed}`);
          return;
        }

        if (msg.event === 'ready') {
          this.pobVersion = typeof msg.pobVersion === 'string' ? msg.pobVersion : null;
          this.bootMs = typeof msg.bootMs === 'number' ? msg.bootMs : null;
          this.lastUsedAt = Date.now();
          this.bumpIdleTimer();
          if (!settled) {
            settled = true;
            clearTimeout(bootTimer);
            resolve();
          }
          return;
        }

        if (msg.event === 'fatal') {
          const errMsg = typeof msg.error === 'string' ? msg.error : 'PoB worker fatal boot error';
          this.lastError = errMsg;
          if (!settled) {
            settled = true;
            clearTimeout(bootTimer);
            reject(new Error(errMsg));
          }
          return;
        }

        const id = typeof msg.id === 'string' ? msg.id : null;
        if (id && this.pending.has(id)) {
          const req = this.pending.get(id)!;
          this.pending.delete(id);
          clearTimeout(req.timer);
          if (msg.ok) {
            req.resolve(msg.result);
          } else {
            req.reject(new Error(typeof msg.error === 'string' ? msg.error : 'PoB worker RPC failed'));
          }
        }
      });

      child.on('error', (err) => {
        this.lastError = err.message;
        if (!settled) {
          settled = true;
          clearTimeout(bootTimer);
          reject(err);
        }
        this.failAllPending(err);
        this.cleanupRefs(child);
      });

      child.on('exit', (code, signal) => {
        const tail = this.stderrTail.slice(-6).join(' | ');
        const reason = `PoB ${this.game} worker exited (code=${code}, signal=${signal})${tail ? `: ${tail}` : ''}`;
        if (!settled) {
          settled = true;
          clearTimeout(bootTimer);
          this.lastError = reason;
          reject(new Error(reason));
        }
        this.failAllPending(new Error(reason));
        this.cleanupRefs(child);
      });
    });

    try {
      await this.starting;
    } finally {
      this.starting = null;
    }
  }

  private failAllPending(err: Error) {
    for (const [, req] of this.pending) {
      clearTimeout(req.timer);
      req.reject(err);
    }
    this.pending.clear();
  }

  private cleanupRefs(child: ChildProcessWithoutNullStreams) {
    if (this.proc === child) {
      this.proc = null;
      this.loadedCacheKey = null;
      this.loadedSummary = null;
      if (this.rl) {
        this.rl.close();
        this.rl = null;
      }
      if (this.idleTimer) {
        clearTimeout(this.idleTimer);
        this.idleTimer = null;
      }
    }
  }

  call<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs?: number): Promise<T> {
    const task = this.queue.then(async () => {
      await this.ensureStarted();
      const proc = this.proc;
      if (!proc || !proc.stdin.writable) {
        throw new Error(`PoB ${this.game} worker stdin is not writable`);
      }
      const id = `rpc-${this.nextId++}`;
      const limit = timeoutMs ?? this.cfg.requestTimeoutMs;

      const result = await new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error(`PoB ${this.game} RPC '${method}' timed out after ${limit}ms`));
        }, limit);
        this.pending.set(id, { resolve, reject, timer });
        proc.stdin.write(JSON.stringify({ id, method, params }) + '\n');
      });

      this.lastUsedAt = Date.now();
      this.bumpIdleTimer();
      return result as T;
    });

    this.queue = task.catch(() => undefined);
    return task;
  }

  async shutdown(): Promise<void> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    const proc = this.proc;
    if (!proc) return;
    try {
      if (proc.stdin.writable) {
        proc.stdin.write(JSON.stringify({ id: 'shutdown', method: 'shutdown', params: {} }) + '\n');
        proc.stdin.end();
      }
    } catch {
      // ignore
    }
    await new Promise<void>((resolve) => {
      const killTimer = setTimeout(() => {
        try {
          proc.kill();
        } catch {
          // ignore
        }
        resolve();
      }, 1500);
      proc.once('exit', () => {
        clearTimeout(killTimer);
        resolve();
      });
    });
    this.cleanupRefs(proc);
  }
}

export class PobWorkerPool {
  readonly cfg: PobCalcConfig;
  private readonly workers: Record<GameId, PersistentPobWorker>;

  constructor(cfg: PobCalcConfig) {
    this.cfg = cfg;
    this.workers = {
      poe1: new PersistentPobWorker('poe1', cfg.pob1Root, cfg),
      poe2: new PersistentPobWorker('poe2', cfg.pob2Root, cfg)
    };
  }

  getStatus(): PobPoolStatus {
    return {
      pythonExecutable: this.cfg.pythonExecutable,
      idleTimeoutMs: this.cfg.idleTimeoutMs,
      poe1: this.workers.poe1.getStatus(),
      poe2: this.workers.poe2.getStatus()
    };
  }

  private computeCacheKey(opts: {
    xmlPath?: string;
    xmlText?: string;
    configInputs?: Record<string, boolean | number | string>;
    customMods?: string[];
  }): string | null {
    const ovHash =
      opts.configInputs || (opts.customMods && opts.customMods.length > 0)
        ? ':ov:' +
          crypto
            .createHash('sha1')
            .update(JSON.stringify({ c: opts.configInputs ?? null, m: opts.customMods ?? null }))
            .digest('hex')
        : '';
    if (opts.xmlText) {
      return 'text:' + crypto.createHash('sha1').update(opts.xmlText).digest('hex') + ovHash;
    }
    if (opts.xmlPath && fs.existsSync(opts.xmlPath)) {
      const stat = fs.statSync(opts.xmlPath);
      return `file:${path.resolve(opts.xmlPath)}:${stat.size}:${Math.floor(stat.mtimeMs)}${ovHash}`;
    }
    return null;
  }

  async loadBuild(opts: {
    game: GameId;
    xmlPath?: string;
    xmlText?: string;
    name?: string;
    configInputs?: Record<string, boolean | number | string>;
    customMods?: string[];
    forceReload?: boolean;
  }): Promise<BuildCalcSummary> {
    const worker = this.workers[opts.game];
    const cacheKey = this.computeCacheKey(opts);
    if (!opts.forceReload && cacheKey && worker.isRunning() && worker.loadedCacheKey === cacheKey && worker.loadedSummary) {
      return { ...worker.loadedSummary, cacheHit: true };
    }

    const summary = await worker.call<BuildCalcSummary>('load_xml', {
      xmlPath: opts.xmlPath,
      xmlText: opts.xmlText,
      name: opts.name,
      configInputs: opts.configInputs,
      customMods: opts.customMods
    });
    worker.loadedCacheKey = cacheKey;
    worker.loadedSummary = summary;
    return { ...summary, cacheHit: false };
  }

  async getSummary(game: GameId): Promise<BuildCalcSummary> {
    const worker = this.workers[game];
    if (!worker.isRunning() || !worker.loadedSummary) {
      throw new Error(`No build loaded in ${game} worker yet; call pob_load_build first.`);
    }
    const summary = await worker.call<BuildCalcSummary>('get_summary', {});
    worker.loadedSummary = summary;
    return summary;
  }

  async diffItem(opts: {
    game: GameId;
    xmlPath?: string;
    xmlText?: string;
    slotName?: string;
    itemText: string;
  }): Promise<ItemDiffResult> {
    if (opts.xmlPath || opts.xmlText) {
      await this.loadBuild({ game: opts.game, xmlPath: opts.xmlPath, xmlText: opts.xmlText });
    }
    const worker = this.workers[opts.game];
    const raw = await worker.call<Omit<ItemDiffResult, 'game'>>('diff_item', {
      slotName: opts.slotName,
      itemText: opts.itemText
    });
    return { game: opts.game, ...raw };
  }

  async diffBatch(opts: {
    game: GameId;
    xmlPath?: string;
    xmlText?: string;
    slotName?: string;
    sortBy?: 'primaryDps' | 'totalEhp' | 'physMaxHit' | 'chaosResist' | 'life';
    items: Array<{
      id?: string;
      label?: string;
      slotName?: string;
      itemText: string;
      price?: number | null;
      currency?: string | null;
    }>;
  }): Promise<BatchDiffResult> {
    if (opts.xmlPath || opts.xmlText) {
      await this.loadBuild({ game: opts.game, xmlPath: opts.xmlPath, xmlText: opts.xmlText });
    }
    const worker = this.workers[opts.game];
    const sortBy = opts.sortBy ?? 'primaryDps';
    const raw = await worker.call<Omit<BatchDiffResult, 'game' | 'sortBy'>>('diff_items_batch', {
      slotName: opts.slotName,
      items: opts.items
    });

    const sorted = [...raw.results].sort((a, b) => {
      if (a.ok !== b.ok) return a.ok ? -1 : 1;
      const va = a.delta?.[sortBy] ?? -Infinity;
      const vb = b.delta?.[sortBy] ?? -Infinity;
      return vb - va;
    });

    return {
      game: opts.game,
      sortBy,
      before: raw.before,
      count: sorted.length,
      results: sorted,
      calcMs: raw.calcMs
    };
  }

  async simulateMod(opts: {
    game: GameId;
    xmlPath?: string;
    xmlText?: string;
    slotName: string;
    addMods?: string[];
    replaceMods?: Array<{ match: string; with: string }>;
    quality?: number;
  }): Promise<ModSimulateResult> {
    if (opts.xmlPath || opts.xmlText) {
      await this.loadBuild({ game: opts.game, xmlPath: opts.xmlPath, xmlText: opts.xmlText });
    }
    const worker = this.workers[opts.game];
    const raw = await worker.call<Omit<ModSimulateResult, 'game'>>('simulate_mod', {
      slotName: opts.slotName,
      addMods: opts.addMods,
      replaceMods: opts.replaceMods,
      quality: opts.quality
    });
    return { game: opts.game, ...raw };
  }

  async getSlotRaw(game: GameId, slotName: string): Promise<{
    slotName: string;
    equipped: boolean;
    name?: string;
    baseName?: string;
    rarity?: string;
    raw: string | null;
  }> {
    const worker = this.workers[game];
    return worker.call('get_slot_raw', { slotName });
  }

  async scanTree(opts: {
    game: GameId;
    xmlPath?: string;
    xmlText?: string;
    configInputs?: Record<string, boolean | number | string>;
    customMods?: string[];
    maxDist?: number;
    sortBy?: TreeScanSortBy;
    topK?: number;
    includeSmall?: boolean;
    includeLowValueAllocated?: boolean;
  }): Promise<TreeScanResult> {
    if (opts.xmlPath || opts.xmlText) {
      await this.loadBuild({
        game: opts.game,
        xmlPath: opts.xmlPath,
        xmlText: opts.xmlText,
        configInputs: opts.configInputs,
        customMods: opts.customMods
      });
    }
    const worker = this.workers[opts.game];
    const raw = await worker.call<Record<string, unknown>>(
      'scan_tree',
      {
        maxDist: opts.maxDist ?? 4,
        sortBy: opts.sortBy ?? 'balanced',
        topK: opts.topK ?? 12,
        includeSmall: Boolean(opts.includeSmall),
        includeLowValueAllocated: opts.includeLowValueAllocated !== false
      },
      Math.max(this.cfg.requestTimeoutMs, 60_000)
    );
    const zhDir = opts.game === 'poe2' ? this.cfg.translateZhDirPoe2 : this.cfg.translateZhDir;
    return normalizeAndTranslateTreeScan(raw, zhDir);
  }

  /**
   * Derive the dynamic node ids PoB assigns to socketed cluster-jewel passives.
   *
   * Cluster passives sit at `65536 + per-instance hash`, computed by PoB while it
   * builds the cluster subgraphs. A hand-built XML cannot express them, so an
   * export that only lists normal tree nodes silently loses every cluster
   * notable. This asks PoB to rebuild the subgraphs and returns the ids.
   */
  async deriveClusterNodes(opts: {
    game: GameId;
    xmlPath?: string;
    xmlText?: string;
    hashesEx?: number[];
    passivesJson?: string;
    className?: string;
    league?: string;
    level?: number;
  }): Promise<{
    subgraphSockets: Array<{
      socketId: number;
      nodes: Array<{ id: number; name?: string; alloc?: boolean }>;
    }>;
    nodeIds: number[];
    allocatedIds: number[];
    importInfo?: { ok: boolean; error?: string } | null;
    deriveMs: number;
  }> {
    if (opts.xmlPath || opts.xmlText) {
      await this.loadBuild({ game: opts.game, xmlPath: opts.xmlPath, xmlText: opts.xmlText });
    }
    const worker = this.workers[opts.game];
    return worker.call(
      'derive_cluster_nodes',
      {
        hashesEx: opts.hashesEx,
        passivesJson: opts.passivesJson,
        className: opts.className,
        league: opts.league,
        level: opts.level
      },
      Math.max(this.cfg.requestTimeoutMs, 60_000)
    );
  }

  async closeAll(): Promise<void> {
    await Promise.all([this.workers.poe1.shutdown(), this.workers.poe2.shutdown()]);
  }
}
