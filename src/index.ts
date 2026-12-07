#!/usr/bin/env node
import fs from 'node:fs';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig } from './config.js';
import { createPobCalcServer } from './server.js';
import { PobWorkerPool } from './worker-pool.js';

async function runSelfTest(pool: PobWorkerPool) {
  const status = pool.getStatus();
  console.log('[selftest] config:', JSON.stringify(status, null, 2));

  const sampleXml =
    process.env.POB1_SELFTEST_XML ||
    'D:/PoeCharm/PathOfBuildingCommunity-Portable/Builds/s31召唤远程幻化武器/sigua.xml';

  if (status.poe1.available && fs.existsSync(sampleXml)) {
    const t0 = Date.now();
    const summary = await pool.loadBuild({ game: 'poe1', xmlPath: sampleXml });
    console.log(
      `[selftest] PoB1 loaded '${summary.buildName}' in ${Date.now() - t0}ms: ` +
        `Life=${summary.metrics.defence.life}, EHP=${summary.metrics.defence.totalEhp}, ` +
        `Res=${summary.metrics.resistances.fire}/${summary.metrics.resistances.cold}/${summary.metrics.resistances.lightning}/${summary.metrics.resistances.chaos}, ` +
        `PrimaryDPS(${summary.metrics.primaryDpsSource})=${summary.metrics.primaryDps}`
    );

    const sim = await pool.simulateMod({
      game: 'poe1',
      slotName: 'Ring 1',
      addMods: ['+15% to Chaos Resistance', '+50 to maximum Life']
    });
    console.log(
      `[selftest] PoB1 simulate_mod on Ring 1 (${sim.calcMs}ms): ` +
        `ΔLife=${sim.delta.life}, ΔEHP=${sim.delta.totalEhp}, ΔChaosTotal=${sim.delta.chaosResistTotal}`
    );
  } else {
    console.log(`[selftest] Skipped PoB1 build test (available=${status.poe1.available}, xmlExists=${fs.existsSync(sampleXml)})`);
  }

  await pool.closeAll();
  console.log('[selftest] PASS');
}

async function main() {
  const cfg = loadConfig();
  const pool = new PobWorkerPool(cfg);

  if (process.argv.includes('--selftest')) {
    try {
      await runSelfTest(pool);
      process.exit(0);
    } catch (err) {
      console.error('[selftest] FAIL:', err);
      await pool.closeAll();
      process.exit(1);
    }
  }

  const server = createPobCalcServer(pool);
  const transport = new StdioServerTransport();

  const cleanup = async () => {
    await pool.closeAll();
    process.exit(0);
  };
  process.on('SIGINT', () => void cleanup());
  process.on('SIGTERM', () => void cleanup());

  await server.connect(transport);
}

main().catch((err) => {
  console.error('pob-calc-mcp fatal error:', err);
  process.exit(1);
});
