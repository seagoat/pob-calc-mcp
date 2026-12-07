export type GameId = 'poe1' | 'poe2';

export interface MinionOffenceMetrics {
  combinedDps: number;
  totalDps: number;
  totalDotDps: number;
  poisonDps: number;
  poisonChance: number | null;
  poisonStacks: number | null;
  speed: number | null;
  life: number | null;
}

export interface OffenceMetrics {
  fullDps: number;
  combinedDps: number;
  totalDps: number;
  totalDotDps: number;
  hitChance: number | null;
  speed: number | null;
  critChance: number | null;
  critMultiplier: number | null;
  minion: MinionOffenceMetrics | null;
}

export interface DefenceMetrics {
  life: number;
  lifeUnreserved: number | null;
  mana: number;
  manaUnreserved: number | null;
  energyShield: number;
  ward: number | null;
  armour: number;
  evasion: number;
  totalEhp: number;
  physMaxHit: number;
  fireMaxHit: number;
  coldMaxHit: number;
  lightningMaxHit: number;
  chaosMaxHit: number;
  blockChance: number;
  spellBlockChance: number;
  spellSuppressionChance: number;
  lifeRegen: number | null;
  netLifeRegen: number | null;
  movementSpeedMod: number | null;
}

export interface ResistanceMetrics {
  fire: number;
  cold: number;
  lightning: number;
  chaos: number;
  fireMax: number;
  coldMax: number;
  lightningMax: number;
  chaosMax: number;
  fireTotal: number | null;
  coldTotal: number | null;
  lightningTotal: number | null;
  chaosTotal: number | null;
  fireOverCap: number | null;
  coldOverCap: number | null;
  lightningOverCap: number | null;
  chaosOverCap: number | null;
}

export interface AttributeMetrics {
  str: number;
  dex: number;
  int: number;
  strReq: number | null;
  dexReq: number | null;
  intReq: number | null;
}

export interface CalcMetrics {
  primaryDps: number;
  primaryDpsSource: string;
  isMinion: boolean;
  offence: OffenceMetrics;
  defence: DefenceMetrics;
  resistances: ResistanceMetrics;
  attributes: AttributeMetrics;
}

export interface CalcDelta {
  primaryDps: number;
  primaryDpsPct: number | null;
  fullDps: number;
  minionCombinedDps: number;
  life: number;
  energyShield: number;
  armour: number;
  evasion: number;
  totalEhp: number;
  totalEhpPct: number | null;
  physMaxHit: number;
  fireMaxHit: number;
  coldMaxHit: number;
  lightningMaxHit: number;
  chaosMaxHit: number;
  blockChance: number;
  spellBlockChance: number;
  spellSuppressionChance: number;
  fireResist: number;
  coldResist: number;
  lightningResist: number;
  chaosResist: number;
  fireResistTotal: number;
  coldResistTotal: number;
  lightningResistTotal: number;
  chaosResistTotal: number;
  str: number;
  dex: number;
  int: number;
}

export interface EquippedSlotSummary {
  slotName: string;
  itemId: number;
  name: string;
  baseName: string;
  rarity: string;
}

export interface BuildCalcSummary {
  game: GameId;
  pobVersion: string;
  buildName: string;
  xmlPath: string | null;
  characterLevel: number | null;
  className: string | null;
  ascendancyName: string | null;
  mainSkill: string | null;
  metrics: CalcMetrics;
  equippedSlots: EquippedSlotSummary[];
  loadMs?: number;
  cacheHit?: boolean;
}

export interface ItemDiffResult {
  game: GameId;
  slotName: string;
  replacedItem: { name: string; baseName: string; rarity: string } | null;
  candidateItem: { name: string; baseName: string; rarity: string };
  before: CalcMetrics;
  after: CalcMetrics;
  delta: CalcDelta;
  calcMs: number;
}

export interface BatchDiffEntry {
  id: string;
  label: string;
  ok: boolean;
  slotName?: string;
  price?: number | null;
  currency?: string | null;
  replacedItem?: string | null;
  candidateName?: string;
  after?: CalcMetrics;
  delta?: CalcDelta;
  error?: string;
}

export interface BatchDiffResult {
  game: GameId;
  sortBy: string;
  before: CalcMetrics;
  count: number;
  results: BatchDiffEntry[];
  calcMs: number;
}

export interface ModSimulateResult {
  game: GameId;
  slotName: string;
  originalItem: { name: string; baseName: string; rarity: string };
  modifiedRaw: string;
  before: CalcMetrics;
  after: CalcMetrics;
  delta: CalcDelta;
  calcMs: number;
}

export interface WorkerGameStatus {
  game: GameId;
  pobRoot: string;
  available: boolean;
  running: boolean;
  pobVersion: string | null;
  bootMs: number | null;
  loadedBuild: string | null;
  loadedXmlPath: string | null;
  lastUsedAt: string | null;
  error: string | null;
}

export interface PobPoolStatus {
  pythonExecutable: string;
  idleTimeoutMs: number;
  poe1: WorkerGameStatus;
  poe2: WorkerGameStatus;
}

export type TreeScanSortBy = 'balanced' | 'dps' | 'ehp' | 'survival' | 'physMaxHit' | 'life';

export interface TreePathStep {
  id: number;
  nameEn: string;
  nameCn: string;
  type: string;
}

export interface TreeMaxResDelta {
  fire: number;
  cold: number;
  lightning: number;
  chaos: number;
}

export interface TreePerPointMetrics {
  dpsPct: number;
  ehpPct: number;
  physMaxHit: number;
  life: number;
}

export interface TreeAddCandidate {
  id: number;
  nameEn: string;
  nameCn: string;
  type: string;
  statsEn: string[];
  statsCn: string[];
  points: number;
  path: TreePathStep[];
  delta: CalcDelta;
  maxResDelta: TreeMaxResDelta;
  perPoint: TreePerPointMetrics;
  score: number;
}

export interface TreeMasteryCandidate {
  id: number;
  effectId: number;
  nameEn: string;
  nameCn: string;
  statsEn: string[];
  statsCn: string[];
  points: number;
  path: TreePathStep[];
  delta: CalcDelta;
  maxResDelta: TreeMaxResDelta;
  perPoint: TreePerPointMetrics;
  score: number;
  isUtility: boolean;
}

export interface TreeSocketCandidate {
  id: number;
  nameEn: string;
  nameCn: string;
  type: string;
  points: number;
  path: TreePathStep[];
}

export interface TreeRefundCandidate {
  id: number;
  nameEn: string;
  nameCn: string;
  type: string;
  statsEn: string[];
  statsCn: string[];
  refundPoints: number;
  nodes: TreePathStep[];
  isDeadEndStub: boolean;
  breaksAttrReq: boolean;
  breaksResCap: boolean;
  delta: CalcDelta;
  lossPerPoint: number;
}

export interface TreeScanResult {
  game: GameId;
  pobVersion: string;
  buildName: string;
  xmlPath: string | null;
  characterLevel: number | null;
  translationSource?: string;
  treeMeta: {
    allocatedCount: number;
    treeSignature: string;
    evaluatedCount: number;
  };
  sortBy: TreeScanSortBy;
  maxDist: number;
  before: CalcMetrics;
  topAddNodes: TreeAddCandidate[];
  topMasteries: TreeMasteryCandidate[];
  utilityMasteries: TreeMasteryCandidate[];
  nearbySockets: TreeSocketCandidate[];
  lowValueAllocated: TreeRefundCandidate[];
  calcMs: number;
}
