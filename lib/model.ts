// Radar-2: a sealed DefiLlama snapshot in, a ranked board of pre-token protocols out.
//
// The work runs as a pipeline with four passes. First, eligibility: a protocol can be ranked only
// when the snapshot records no token for it at all, and only when it is not a wrapped, staked or
// bridged product of a token that already trades, not a versioned pool of another protocol, and not
// an exchange product. Second, the watchlist is the floor — every slug on it with enough TVL — and
// the early radar fills the board below that floor with the largest pre-token protocols, held to
// the same rule. Third, scoring: one function turns a protocol's own figures into an implied
// value. Fourth, ranking and farm plans: the board is sorted by implied value, strongest first,
// and each row gets seven steps derived from its category, chains, TVL and age.
//
// No protocol name is ever special-cased. The same arithmetic scores every row, and the dashboard
// shows the multipliers beside the number they produced, so a reader can check the work.
//
// Implied value, from the snapshot's own figures only:
//   worth  = tvl_usd * 0.25
//   growth = 1 + clamp(change_7d, -60, 150) / 100 * 0.6
//   season = 0.55 + min(age_days, 1460) / 1460 * 0.45   (age unknown: 365 days)
//   spread = 1 + min(chains - 1, 5) * 0.05              (one chain: 1.00, six or more: 1.25)
//   value  = max(1, round(worth * growth * season * spread))
//
// TVL is the dominant signal: a launch is worth more when the protocol secures more value, so the
// board is mostly TVL order with growth, seasoning and chain spread as adjustments. Growth rewards
// momentum and punishes a shrinking base; seasoning rewards a protocol that has run for years with
// no token over one listed a month ago; spread rewards being live on many chains.

// --- Tuning ---
//
// The numbers the model runs on, grouped by the factor they belong to. The board carries them on
// every row, and the dashboard states them beside the formula, so the arithmetic is checkable.

const BASE_SHARE = 0.25;
const GROWTH_WEIGHT = 0.6;
const GROWTH_LOW = -60;
const GROWTH_HIGH = 150;
const SEASON_FLOOR = 0.55;
const SEASON_SPAN = 0.45;
const SEASON_HORIZON_DAYS = 1460;
const AGE_WHEN_UNKNOWN_DAYS = 365;
const CHAIN_STEP = 0.05;
const CHAIN_STEPS_CAPPED = 5;

/** The model's tunable constants, as the dashboard states them. */
export interface ModelConstants {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  chain_weight: number;
  chain_cap: number;
}

export const MODEL: ModelConstants = {
  base_multiple: BASE_SHARE,
  growth_weight: GROWTH_WEIGHT,
  growth_floor: GROWTH_LOW,
  growth_cap: GROWTH_HIGH,
  maturity_floor: SEASON_FLOOR,
  maturity_range: SEASON_SPAN,
  maturity_days: SEASON_HORIZON_DAYS,
  unknown_age_days: AGE_WHEN_UNKNOWN_DAYS,
  chain_weight: CHAIN_STEP,
  chain_cap: CHAIN_STEPS_CAPPED,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-2';

/** How many pre-token protocols below the watchlist floor the early radar carries, by TVL. */
export const EARLY_ROWS = 160;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

// --- Input shapes ---

/** One protocol entry from the sealed snapshot: exactly its ten fields. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole sealed snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

// --- Output shapes ---

/** One farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    chain_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row; the farm plan is generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  chain_multiplier: number;
  watchlist: boolean;
}

/** A live-token protocol: it already trades, so the board shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  total_implied_usd: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** The headline sentence's figures: watchlist slugs, board rows, early rows, live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

// --- Small numeric helpers ---

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function numOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Whole days from `from` to `to`, never negative; null when either date is absent or unparseable. */
export function daysSince(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(asOf + 'T00:00:00Z');
  const b = Date.parse(listedAt + 'T00:00:00Z');
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** A multiplier rounded to four decimals, the precision the board carries. */
function round4dp(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

/** Two slugs in board order: alphabetical, so ties break the same way every run. */
function compareSlug(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

// --- Scoring ---
//
// One factor per signal, each a small function of the protocol's own figures. The implied value is
// their product against the TVL base, rounded to a whole dollar and never below one.

/** The growth factor: the seven-day change, clamped, weighted, as a percent and a multiplier. */
function growthFactor(change: number | null, tune: ModelConstants): { pct: number; mult: number } {
  const raw = numOr(change, 0);
  const pct = Math.min(tune.growth_cap, Math.max(tune.growth_floor, raw));
  return { pct, mult: 1 + (pct / 100) * tune.growth_weight };
}

/** The seasoning factor: longer with no token, up to the horizon, earns the higher multiplier. */
function maturityFactor(age: number | null, tune: ModelConstants): number {
  const days = age === null ? tune.unknown_age_days : age;
  const capped = Math.min(Math.max(days, 0), tune.maturity_days);
  return tune.maturity_floor + (capped / tune.maturity_days) * tune.maturity_range;
}

/** The chain-spread factor: each extra chain up to the cap adds one step. */
function breadthFactor(chainCount: number, tune: ModelConstants): number {
  const extra = Math.max(0, chainCount - 1);
  return 1 + Math.min(extra, tune.chain_cap) * tune.chain_weight;
}

/** The four multipliers and the implied value one protocol gets under `tune`. */
export function scoreProtocol(
  protocol: SnapshotProtocol,
  asOf: string,
  tune: ModelConstants,
): { implied: number; growthPct: number; growthMult: number; maturityMult: number; chainMult: number; age: number | null } {
  const age = daysSince(asOf, protocol.listed_at);
  const growth = growthFactor(protocol.change_7d, tune);
  const maturity = maturityFactor(age, tune);
  const breadth = breadthFactor(protocol.chains.length, tune);
  const worth = protocol.tvl_usd * tune.base_multiple;
  const implied = Math.max(1, Math.round(worth * growth.mult * maturity * breadth));
  return { implied, growthPct: growth.pct, growthMult: growth.mult, maturityMult: maturity, chainMult: breadth, age };
}

// --- Eligibility ---
//
// A protocol is rankable only when the snapshot records no token for it and it is not a product of
// a token that already trades. Each check below is one reason to leave a protocol out; a protocol
// passes only when every check is silent. The order of the checks does not matter — any single
// failure excludes the protocol — but the watchlist and the early radar both run the same list.

/** A name ending in a release marker is a pool of another protocol, not a protocol of its own. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A whole word "wrapped", "staked" or "staking" in a name: a product of a token that trades. */
const WRAPPED_OR_STAKED = /\b(wrapped|staked|staking)\b/i;

/** Categories that are a wrapped, staked or bridged product of another protocol, or an exchange. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Exchanges whose name at the start of a protocol's name marks it as their product, not its own. */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Whether a protocol records no token at all. */
export function hasNoToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** One exclusion, as a function: null when the protocol clears it, a reason when it does not. */
type Exclusion = (p: SnapshotProtocol) => string | null;

const EXCLUSIONS: Exclusion[] = [
  (p) => (hasNoToken(p) ? null : 'records a token'),
  (p) => (p.category !== null && EXCLUDED_CATEGORIES.has(p.category) ? 'excluded category ' + p.category : null),
  (p) => (VERSIONED.test(p.name) ? 'versioned pool name' : null),
  (p) => (WRAPPED_OR_STAKED.test(p.name) ? 'wrapped or staked product name' : null),
  (p) => (EXCHANGE_PREFIXES.some((prefix) => p.name.startsWith(prefix)) ? 'exchange product name' : null),
];

/**
 * Whether the board may rank a protocol: pre-token, not an exchange, not a versioned pool, and not
 * a wrapped, staked or bridged product of a token that already trades. This is the watchlist's own
 * definition from the field guide, applied to the early rows as well as the watchlist.
 */
export function passesGate(p: SnapshotProtocol): boolean {
  for (const check of EXCLUSIONS) {
    if (check(p) !== null) return false;
  }
  return true;
}

// --- Board assembly ---

/** The snapshot's protocols keyed by slug. */
function slugIndex(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  const index = new Map<string, SnapshotProtocol>();
  for (const p of protocols) index.set(p.slug, p);
  return index;
}

/** One scored protocol, ready to be ranked. */
interface Scored {
  protocol: SnapshotProtocol;
  score: ReturnType<typeof scoreProtocol>;
}

/** A board row, built from a scored protocol and its rank. */
function boardRowFrom(entry: Scored, rank: number, snapshot: Snapshot, tune: ModelConstants): BoardRow {
  const p = entry.protocol;
  const s = entry.score;
  return {
    rank,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
    token_status: 'pre-token',
    watchlist: snapshot.watchlist.includes(p.slug),
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      base_multiple: tune.base_multiple,
      growth_pct: s.growthPct,
      growth_multiplier: round4dp(s.growthMult),
      maturity_multiplier: round4dp(s.maturityMult),
      chain_multiplier: round4dp(s.chainMult),
      age_days: s.age,
    },
    farm_steps: buildFarmPlan(p, s.age).map(renderStep),
  };
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function assembleBoard(snapshot: Snapshot, tune: ModelConstants = MODEL): BoardRow[] {
  const index = slugIndex(snapshot.protocols);
  const picked = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but
  // the board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const found = index.get(slug);
    if (found !== undefined) picked.set(slug, found);
  }
  // The early radar: pre-token protocols below the watchlist floor, by TVL, capped, and held to the
  // same eligibility rule as the watchlist. Never a replacement for a watchlist row: a chosen
  // protocol stays chosen. A wrapped, staked or bridged product is left out even when its TVL is
  // large.
  const belowFloor = snapshot.protocols.filter(
    (p) => !picked.has(p.slug) && passesGate(p) && p.tvl_usd < snapshot.floor_usd,
  );
  belowFloor.sort((a, b) => b.tvl_usd - a.tvl_usd || compareSlug(a.slug, b.slug));
  for (const p of belowFloor.slice(0, EARLY_ROWS)) picked.set(p.slug, p);

  const scored: Scored[] = [];
  for (const p of picked.values()) {
    scored.push({ protocol: p, score: scoreProtocol(p, snapshot.as_of, tune) });
  }
  scored.sort((a, b) => b.score.implied - a.score.implied || compareSlug(a.protocol.slug, b.protocol.slug));
  return scored.map((entry, i) => boardRowFrom(entry, i + 1, snapshot, tune));
}

// --- Farm plan ---
//
// A protocol's farm plan is seven steps, each an action with a cost and a time, derived from the
// protocol's own record (category, chains, TVL, age) — never from a hand-written list of names.
// The first two steps depend on the category; the rest are the same shape for every protocol. The
// plan book below lists the categories in priority order: the first entry whose keyword appears in
// the category wins, and a protocol in no listed category gets the fallback.

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** One category's two actions, as functions of the protocol's name, capital and chain. */
interface PlanTemplate {
  keys: string[];
  first: (name: string, capital: number, chain: string) => string;
  second: (name: string, capital: number, chain: string, small: number) => string;
}

const PLAN_BOOK: PlanTemplate[] = [
  {
    keys: ['lend', 'cdp', 'collateral'],
    first: (name, capital, chain) => 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.',
    second: (name, _capital, _chain, small) => 'Borrow a small amount, under $' + small + ', against the supply, so the wallet uses both sides of ' + name + "'s market.",
  },
  {
    keys: ['dex', 'yield', 'leveraged farm'],
    first: (name, capital, chain) => 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.',
    second: (name) => 'Swap a small amount through ' + name + "'s pool once, so the wallet is a trader as well as a liquidity provider.",
  },
  {
    keys: ['bridge'],
    first: (name, capital, chain) => 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.',
    second: () => "Use the bridged funds in the destination chain's app once, so the bridge is not a dead end.",
  },
  {
    keys: ['staking', 'restak'],
    first: (name, capital) => 'Stake $' + capital + " of the chain's staking asset through " + name + ' and keep the receipt.',
    second: (name) => 'Restake the receipt token once if ' + name + ' offers it, so the position compounds instead of sitting.',
  },
  {
    keys: ['perpetual', 'derivative'],
    first: (name, capital) => 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.',
    second: () => 'Close the hedge after a week and open a fresh one, so the margin account stays active.',
  },
  {
    keys: ['prediction'],
    first: (name, capital) => 'Fund $' + capital + ' and place one market position on ' + name + '.',
    second: () => 'Settle the first market and place a second one, so the account is not a single bet.',
  },
  {
    keys: ['curator', 'allocator'],
    first: (name, capital, chain) => 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the shares.',
    second: (name) => 'Deposit a second, smaller tranche into a different ' + name + ' vault, so the account holds more than one position.',
  },
  {
    keys: ['stable'],
    first: (name, capital, chain) => 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.',
    second: () => 'Hold the stable asset for a full week and use it in one transaction, so it is not idle.',
  },
  {
    keys: ['rwa'],
    first: (name, capital, chain) => 'Mint $' + capital + " of the protocol's yield asset on " + chain + ' and hold it.',
    second: () => 'Reinvest the first yield payout into the same asset, so the position compounds.',
  },
  {
    keys: ['insurance'],
    first: (name, capital, chain) => 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.',
    second: () => "Check the policy's coverage once a month and renew it if it lapses.",
  },
];

/** The fallback when a protocol's category matches no entry in the plan book. */
const FALLBACK_PLAN: PlanTemplate = {
  keys: [],
  first: (name, capital, chain) => 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.',
  second: (_name, _capital, chain) => 'Make a second, smaller deposit into a different pool or vault on ' + chain + '.',
};

/** The plan-book entry for a protocol's category, first match in priority order. */
function planTemplateFor(category: string | null): PlanTemplate {
  const c = (category ?? '').toLowerCase();
  for (const entry of PLAN_BOOK) {
    for (const key of entry.keys) {
      if (c.includes(key)) return entry;
    }
  }
  return FALLBACK_PLAN;
}

/** One step as a single string: its action, then its cost and time, within the gate's 20..600 characters. */
export function renderStep(step: FarmStep): string {
  let s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
  if (s.length > 600) s = s.slice(0, 596) + '...';
  if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
  return s;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time. The plan is derived
 * from the protocol's own record (category, chains, TVL, age), never from a hand-written list of names.
 */
export function buildFarmPlan(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const template = planTemplateFor(p.category);
  const small = Math.max(10, Math.round(capital / 4));
  const setupGas = capital >= 150 ? 8 : 4;
  return [
    {
      text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.',
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: template.first(p.name, capital, chain),
      cost: '$' + capital + ' of capital and about $' + setupGas + ' of gas',
      time: '15 minutes to set up',
    },
    {
      text: template.second(p.name, capital, chain, small),
      cost: 'about $' + small + ' of capital and about $2 of gas',
      time: '10 minutes',
    },
    {
      text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.',
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.',
      cost: 'the $' + capital + ' stays in the position',
      time: hold + ' days',
    },
    {
      text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.",
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.',
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

// --- Live set and dashboard rows ---

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveSet(snapshot: Snapshot): LiveRow[] {
  const trading = snapshot.protocols.filter((p) => !hasNoToken(p) && p.category !== 'CEX');
  trading.sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd);
  return trading.slice(0, LIVE_ROWS).map((p) => ({
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    mcap_usd: p.mcap_usd,
    change_7d: p.change_7d,
  }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function compactRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    chain_multiplier: row.model.chain_multiplier,
    watchlist: row.watchlist,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, tune: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = assembleBoard(snapshot, tune);
  const live = liveSet(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: tune,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    total_implied_usd: board.reduce((n, r) => n + r.implied_value_usd, 0),
    rows: board.map(compactRow),
    live,
  };
  return { board, radar };
}

// --- Snapshot parsing ---

/** Refuse a snapshot with this message. */
function refuse(message: string): never {
  throw new SnapshotError(message);
}

/** One protocol entry out of the raw JSON, with the optional fields coerced to their types. */
function toProtocol(v: unknown, i: number): SnapshotProtocol {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    refuse('protocol ' + i + ' in snapshot.json is not an object');
  }
  const p = v as Record<string, unknown>;
  const slug = typeof p.slug === 'string' ? p.slug : null;
  const name = typeof p.name === 'string' ? p.name : null;
  const tvl = typeof p.tvl_usd === 'number' && Number.isFinite(p.tvl_usd) ? p.tvl_usd : null;
  if (slug === null || name === null || tvl === null) {
    refuse('protocol ' + i + ' in snapshot.json lacks a slug, a name or a finite TVL');
  }
  const chains = Array.isArray(p.chains)
    ? p.chains.filter((c): c is string => typeof c === 'string')
    : [];
  return {
    slug,
    name,
    category: typeof p.category === 'string' ? p.category : null,
    chains,
    tvl_usd: tvl,
    change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
    mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
    listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
    gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
    symbol: typeof p.symbol === 'string' ? p.symbol : null,
  };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    refuse('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    refuse('snapshot.json is not a JSON object');
  }
  const o = raw as Record<string, unknown>;
  const asOf = typeof o.as_of === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.as_of) ? o.as_of : null;
  if (asOf === null) refuse('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') refuse('snapshot.json has no source');
  const floor = typeof o.floor_usd === 'number' && Number.isSafeInteger(o.floor_usd) && o.floor_usd > 0 ? o.floor_usd : null;
  if (floor === null) refuse('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) refuse('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) {
    refuse('snapshot.json has no watchlist of slugs');
  }
  return {
    as_of: asOf,
    source: o.source as string,
    floor_usd: floor,
    protocols: (o.protocols as unknown[]).map(toProtocol),
    watchlist: o.watchlist as string[],
  };
}

// --- Board validation ---

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) {
    return 'the board misses ' + missing.length + ' watchlist slug' + (missing.length === 1 ? '' : 's') + ': ' + missing.slice(0, 5).join(', ');
  }
  for (let i = 0; i < board.length; i++) {
    if (board[i]!.rank !== i + 1) return 'rank ' + (i + 1) + ' is ' + board[i]!.rank;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return 'row ' + (i + 1) + ' outranks row ' + i + ' on implied value';
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return (
      'all ' +
      board.length +
      ' rows share the same implied value $' +
      board[0]!.implied_value_usd +
      ': a board that ranks nothing by value is not a ranking'
    );
  }
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return r.slug + ' has ' + r.farm_steps.length + ' farm steps';
    for (const s of r.farm_steps) {
      if (s.length < 20 || s.length > 600) return r.slug + ' has a farm step of ' + s.length + ' characters';
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      return r.slug + ' has implied value ' + r.implied_value_usd;
    }
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return 'window.RADAR=' + JSON.stringify(radar) + ';\n';
}
