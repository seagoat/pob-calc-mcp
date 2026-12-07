import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { loadConfig } from './config.js';
import { PobWorkerPool } from './worker-pool.js';

const SIGUA_XML =
  process.env.POB1_SELFTEST_XML ||
  'D:/PoeCharm/PathOfBuildingCommunity-Portable/Builds/s31召唤远程幻化武器/sigua.xml';

test('PoB1 persistent worker: load sigua.xml, cache hit, simulate_mod, diff_item, and batch', async (t) => {
  const cfg = loadConfig();
  const pool = new PobWorkerPool(cfg);
  t.after(async () => {
    await pool.closeAll();
  });

  const status = pool.getStatus();
  assert.equal(status.poe1.available, true, 'PoB1 runtime must be available');
  if (!fs.existsSync(SIGUA_XML)) {
    t.skip(`Sample XML not found at ${SIGUA_XML}`);
    return;
  }

  // 1. Cold boot + XML load
  const s1 = await pool.loadBuild({ game: 'poe1', xmlPath: SIGUA_XML });
  assert.equal(s1.cacheHit, false);
  assert.equal(s1.metrics.resistances.fire, 77);
  assert.equal(s1.metrics.resistances.cold, 76);
  assert.equal(s1.metrics.resistances.lightning, 76);
  assert.equal(s1.metrics.resistances.chaos, 75);
  assert.ok(s1.metrics.defence.life > 5000, `Expected life > 5000, got ${s1.metrics.defence.life}`);
  assert.ok(s1.metrics.defence.totalEhp > 100000, `Expected EHP > 100000, got ${s1.metrics.defence.totalEhp}`);
  assert.equal(s1.metrics.isMinion, true);
  assert.ok(s1.metrics.primaryDps > 50000, `Expected minion DPS > 50000, got ${s1.metrics.primaryDps}`);

  // 2. Cache hit must be instant
  const s2 = await pool.loadBuild({ game: 'poe1', xmlPath: SIGUA_XML });
  assert.equal(s2.cacheHit, true);

  // 3. Simulate adding +60 Life and +15% Chaos Res on Ring 1 (zero mutation)
  const sim = await pool.simulateMod({
    game: 'poe1',
    slotName: 'Ring 1',
    addMods: ['+60 to maximum Life', '+15% to Chaos Resistance']
  });
  assert.ok(sim.delta.life >= 60, `Expected ΔLife >= 60, got ${sim.delta.life}`);
  assert.ok(sim.delta.chaosResistTotal >= 15, `Expected ΔChaosTotal >= 15, got ${sim.delta.chaosResistTotal}`);
  assert.ok(sim.delta.totalEhp > 0, `Expected ΔEHP > 0, got ${sim.delta.totalEhp}`);

  // 4. Diff a real candidate Amethyst Ring hot-swap
  const candidateRing = [
    'Rarity: RARE',
    'Test Band',
    'Amethyst Ring',
    'Item Level: 85',
    'Implicits: 1',
    '+23% to Chaos Resistance',
    '+75 to maximum Life',
    '+45% to Fire Resistance',
    '+45% to Cold Resistance',
    '+45% to Lightning Resistance',
    'Minions deal 22% increased Damage'
  ].join('\n');

  const diff = await pool.diffItem({
    game: 'poe1',
    slotName: 'LeftRing', // alias test -> Ring 1
    itemText: candidateRing
  });
  assert.equal(diff.slotName, 'Ring 1');
  assert.equal(diff.candidateItem.baseName, 'Amethyst Ring');
  assert.equal(typeof diff.delta.primaryDps, 'number');
  assert.equal(typeof diff.delta.totalEhp, 'number');

  // 5. Batch diff of 2 rings sorted by life
  const weakRing = [
    'Rarity: RARE',
    'Weak Ring',
    'Iron Ring',
    'Item Level: 70',
    'Implicits: 1',
    'Adds 1 to 4 Physical Damage to Attacks',
    '+10 to maximum Life'
  ].join('\n');

  const batch = await pool.diffBatch({
    game: 'poe1',
    slotName: 'Ring 1',
    sortBy: 'life',
    items: [
      { id: 'weak', label: 'Weak Ring', itemText: weakRing, price: 5, currency: 'chaos' },
      { id: 'strong', label: 'Test Band', itemText: candidateRing, price: 2, currency: 'divine' }
    ]
  });
  assert.equal(batch.count, 2);
  assert.equal(batch.results[0]?.id, 'strong');
  assert.equal(batch.results[0]?.currency, 'divine');
  assert.equal(batch.results[1]?.id, 'weak');

  // 6. Scan passive tree around current path & verify official zh-rCN translations
  const scan = await pool.scanTree({
    game: 'poe1',
    maxDist: 4,
    sortBy: 'survival',
    topK: 10
  });
  assert.ok(scan.treeMeta.allocatedCount > 80, `Expected allocatedCount > 80, got ${scan.treeMeta.allocatedCount}`);
  assert.ok(scan.topAddNodes.length > 0, 'Expected at least 1 nearby notable/keystone candidate');
  assert.ok(scan.lowValueAllocated.length > 0, 'Expected at least 1 removable allocated leaf/stub');
  const hasZh = scan.topAddNodes.some((n) => /[\u4e00-\u9fa5]/.test(n.nameCn));
  assert.equal(hasZh, true, 'Expected PoeCharm official zh-rCN node names');

  // 7. Verify original loaded build was NOT mutated
  const afterSummary = await pool.getSummary('poe1');
  assert.equal(afterSummary.metrics.defence.life, s1.metrics.defence.life);
  assert.equal(afterSummary.metrics.resistances.fire, 77);
});
