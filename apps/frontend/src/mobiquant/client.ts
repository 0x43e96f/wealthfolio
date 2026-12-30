export interface Holding {
  asset: string;
  symbol: string;
  quantity: string;
  usd_value: string | null;
  scope: string;
  kind: string;
  currency?: string;
  native_value?: string | null;
  cost?: string | null;
  pnl?: string | null;
}
export interface Fill {
  connection_id: string;
  account: string;
  source_id: string;
  occurred_at: string;
  asset: string;
  amount: string;
  price: string;
  quote: string;
  fee: string;
  pnl: string | null;
  scope: string;
}
export interface TradeSummary {
  connection_id: string;
  account: string;
  instrument: string;
  scope: string;
  quote: string;
  fills: number;
  first: string;
  last: string;
  bought: string;
  average_buy: string | null;
  sold: string;
  average_sell: string | null;
  net_position: string;
  average_cost: string | null;
  fees: string;
  realized: string;
  basis: "source" | "computed" | "incomplete";
  opening_position?: string | null;
}
export interface Period {
  period: string;
  close_date: string;
  close_usd: string;
  cashout_usd: string;
  change_usd: string | null;
  result_usd: string | null;
  basis_changed: boolean;
}
export type Market = "crypto" | "us" | "cnhk";
// This year's result: now minus the year's start minus what was put in since. `parts` says how much of an
// account's result belongs to which market; `missing` names the accounts that could not be valued.
export interface ThisYear {
  year: string;
  totals: Partial<Record<Market | "all", string>>;
  rows: {
    name: string;
    start_usd: string;
    added_usd: string;
    now_usd: string;
    result_usd: string;
    parts: Partial<Record<Market, string>>;
    approximate?: boolean; // its start and its present were not counted the same way
  }[];
  missing: string[];
}
export interface Finance {
  this_year?: ThisYear;
  points: {
    date: string;
    net_usd: string;
    cashout_usd: string;
    generated_usd: string;
    source: "manual" | "synced";
  }[];
  monthly: Period[];
  yearly: Period[];
  destinations: {
    destination: string;
    moved_usd: string;
    share: string | null;
    held_usd: string | null;
    difference_usd: string | null;
    places: { place: string; usd: string }[];
  }[];
  by_year: ({ year: string } & Record<string, string>)[];
  records: {
    id: string;
    day: string;
    place: string;
    usd: string;
    destination: string;
    note: string;
    source: string;
  }[];
  cashout_total_usd: string;
  kept_usd: string;
  note: string;
}
// Record money taken out of crypto: when, through what, how much, to where.
export async function saveCashout(body: {
  day: string;
  place: string;
  usd: string;
  destination: string;
  note?: string;
}): Promise<void> {
  const response = await fetch("api/assets/cashouts", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error("日期、金额或去向不对");
}
// Correct one cash-out: every field the owner can type may change.
export async function updateCashout(
  id: string,
  body: { day: string; place: string; usd: string; destination: string; note: string },
): Promise<void> {
  const response = await fetch("api/assets/cashouts/" + encodeURIComponent(id), {
    method: "PATCH",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error("日期、金额或去向不对");
}
export interface SpendingRecord {
  id: string;
  day: string;
  kind: string;
  description: string;
  card: string;
  usd: string;
  orig_amount: string;
  orig_currency: string;
  cashback_usd: string;
  mcc: string;
  status: string;
  // Where the row came from (etherfi, amex, alipay, ctrip …); places a row with no currency.
  source?: string;
  category: string;
  owner: "self" | "other";
  counted: boolean;
  // What the page shows for the row (a card fee also names its card); the stored
  // description stays the key a merchant's category is looked up by.
  label?: string;
  // The trip the row belongs to (an id), or "" for none.
  trip?: string;
  // Every tag on the row: a trip (value = its name), a means of transport, 订阅, 医疗,
  // or one of the owner's own. Tags slice spending next to the category.
  tags?: { kind: string; value: string }[];
}
export interface SpendTrip {
  id: string;
  name: string;
  start_day: string;
  end_day: string;
  note: string;
  total_usd: string;
  count: number;
  categories: Record<string, string>;
}
export interface Spending {
  records: SpendingRecord[];
  trips?: SpendTrip[];
  categories: string[];
  groups?: { order: string[]; of: Record<string, string> };
  tag_kinds?: { kind: string; source: "trip" | "derived" | "manual" }[];
  cards: { card: string; owner: "self" | "other"; total_usd: string; count: number }[];
  topup_check: {
    source: string;
    month: string;
    topup_usd: string;
    recorded_usd: string;
    gap_usd: string;
  }[];
  cashback_earned_usd: string;
  cashback_claimed_usd: string;
}
async function sendSpending(path: string, method: string, body: unknown): Promise<Response> {
  return fetch("api/assets/spending" + path, {
    method,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
// File every purchase at one merchant under a category.
export async function saveMerchantCategory(merchant: string, category: string): Promise<void> {
  if (!(await sendSpending("/categories", "PUT", { merchant, category })).ok)
    throw new Error("分类保存失败");
}
// Trips tag spending by date without changing its category.
export async function saveTrip(
  id: string | null,
  body: { name: string; start_day: string; end_day: string; note: string },
): Promise<void> {
  const response = await sendSpending(
    id ? "/trips/" + encodeURIComponent(id) : "/trips",
    id ? "PATCH" : "POST",
    body,
  );
  if (!response.ok) throw new Error("名称或日期不对");
}
export async function deleteTrip(id: string): Promise<void> {
  if (!(await sendSpending("/trips/" + encodeURIComponent(id), "DELETE", undefined)).ok)
    throw new Error("删除失败");
}
// Pin one row to a trip (its id), to "none", or back to the dates ("auto").
export async function markTrip(txn_id: string, trip: string): Promise<void> {
  if (!(await sendSpending("/trip-marks", "PUT", { txn_id, trip })).ok)
    throw new Error("旅行保存失败");
}
// Put one of the owner's own tags on a row (on) or take it off.
export async function markTag(txn_id: string, tag: string, on: boolean): Promise<void> {
  if (!(await sendSpending("/tag-marks", "PUT", { txn_id, tag, on })).ok)
    throw new Error("标签保存失败");
}
// Store an ether.fi card export; days already stored are not added twice.
export async function importCardCsv(csv: string): Promise<{ rows: number; new: number }> {
  const response = await sendSpending("/import", "POST", { csv });
  if (!response.ok) throw new Error("不是 ether.fi 导出的交易记录");
  return (await response.json()) as { rows: number; new: number };
}
// Remove one cash-out the owner entered wrongly.
export async function deleteCashout(id: string): Promise<void> {
  const response = await fetch("api/assets/cashouts/" + encodeURIComponent(id), {
    method: "DELETE",
    credentials: "same-origin",
  });
  if (!response.ok) throw new Error("删除失败");
}
export interface YieldRow {
  connection_id: string;
  account: string;
  asset: string;
  scope: string;
  class: string;
  usd: string;
  // The holding in the asset's own units, the part of `usd` counted as earning, and the
  // quantity the owner said earns the rate (null: all of it).
  quantity?: string;
  earning_usd?: string;
  limit?: string | null;
  apy?: string;
  source?: "manual" | "auto";
  updated_at?: string | null;
  monthly_usd?: string;
}
export interface Yields {
  rows: YieldRow[];
  unset: YieldRow[];
  earning_usd: string;
  weighted_apy: string | null;
  monthly_usd: string;
  yearly_usd: string;
  idle_usd: string;
}
// Enter, change or (with null) clear the yearly rate of one holding.
export async function saveYield(
  connection_id: string,
  asset: string,
  apy: string | null,
): Promise<void> {
  const response = await fetch("api/assets/yields", {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ connection_id, asset, apy }),
  });
  if (!response.ok) throw new Error("年化需为 0–1000 之间的数字");
}
// Enter, change or (with null) clear how much of one holding earns its rate, in the
// asset's own units: an exchange may pay the rate on the first so many only.
export async function saveYieldLimit(
  connection_id: string,
  asset: string,
  quantity: string | null,
): Promise<void> {
  const response = await fetch("api/assets/yields/limit", {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ connection_id, asset, quantity }),
  });
  if (!response.ok) throw new Error("计息数量需为大于 0 的数字");
}
export interface Trades {
  fills: Fill[];
  total: number;
  summary: TradeSummary[];
}
// A price or size as the source gave it, trimmed of trailing zeros, never rounded
// through a float beyond eight decimals.
export function plain(value: string | null | undefined): string {
  if (value == null || !/^-?\d+(?:\.\d+)?$/.test(value)) return "—";
  const [whole, fraction = ""] = value.split(".");
  const kept = fraction.slice(0, 8).replace(/0+$/, "");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return kept ? `${grouped}.${kept}` : grouped;
}
export interface Position {
  instrument: string;
  side: string;
  quantity: string;
  notional_usd: string | null;
  unrealized_pnl: string | null;
}
export interface Snapshot {
  net_usd: string | null;
  source_time: string;
  holdings: Holding[];
  positions: Position[];
  balances_complete: boolean;
  missing: string[];
}
export interface Account {
  id: string;
  label: string;
  provider: string;
  group?: string;
  ownership: string;
  enabled: boolean;
  included: boolean;
  stale: boolean;
  status: string;
  error_code: string | null;
  snapshot: Snapshot | null;
}
export interface Event {
  connection_id: string;
  source_id: string;
  occurred_at: string;
  kind: string;
  asset: string;
  amount: string;
  fee: string;
}
export interface AllocationSource {
  account: string;
  provider: string;
  scope: string;
  quantity: string;
  usd: string | null;
}
export interface Allocation {
  holdings_usd: string | null;
  by_platform: { provider: string; accounts: number; usd: string; share: string | null }[];
  // Custody: exchanges and wallets ("crypto") beside brokers and banks ("traditional").
  by_realm?: {
    realm: string;
    usd: string;
    share: string | null;
    accounts: { account: string; provider: string; usd: string }[];
  }[];
  by_asset: {
    asset: string;
    symbol: string;
    class: string;
    quantity: string;
    usd: string;
    share: string | null;
    sources: AllocationSource[];
  }[];
  by_class: { class: string; usd: string; share: string | null }[];
  by_denomination?: {
    denomination: string;
    usd: string;
    share: string | null;
    classes: { class: string; usd: string }[];
    items: { symbol: string; usd: string }[];
  }[];
  unpriced: (AllocationSource & { symbol: string })[];
  observations: { kind: string; subject?: string; share?: string; count?: number }[];
}
export interface Exposure {
  long_usd: string;
  short_usd: string;
  net_usd: string;
  gross_usd: string;
  gross_to_net_assets: string | null;
  unvalued_positions: number;
  by_instrument: { instrument: string; long_usd: string; short_usd: string; net_usd: string }[];
}
export interface History {
  points: {
    date: string;
    net_usd: string;
    valued_accounts: number;
    complete: boolean;
    change_usd?: string | null;
    change_pct?: string | null;
  }[];
  included_accounts: number;
  note: string;
}
export interface Group {
  name: string;
  accounts: string[];
  included_accounts: number;
  net_usd: string | null;
  complete: boolean;
}
// What the owner reports having put into an account, net of what he took out, one row per currency
// (MobiQuant's runbook, *Deposits the owner reports*). `usd` is those at the shared rate and `gain_usd`
// the account's net assets minus it; both null when the account has no reading or a currency no rate.
export interface CapitalRow {
  currency: string;
  amount: string;
  note: string;
  updated_at?: string;
}
export interface CapitalIn {
  items: CapitalRow[];
  usd: string | null;
  gain_usd: string | null;
}
export interface AccountSummary {
  net_usd: string | null;
  cash_usd: string;
  invested_usd: string;
  gross_exposure_usd: string;
  borrowed_usd: string;
  leverage: string | null;
  by_currency?: { currency: string; native: string; usd: string }[];
}
export interface Context {
  groups?: Group[];
  account_summaries?: Record<string, AccountSummary>;
  capital_in?: Record<string, CapitalIn>;
  fx?: Record<string, string>;
  net_by_currency?: Record<string, string>;
  allocation?: Allocation;
  exposure?: Exposure;
  overview: {
    known_net_usd: string | null;
    included_accounts: number;
    valued_accounts: number;
    complete: boolean;
    accounts: Account[];
    issues: { connection_id: string; reason: string }[];
    as_of: string;
  };
  recent_events: Event[];
  reconciliation: {
    observed_change_usd: string | null;
    daily_pnl_usd: string | null;
    reason: string;
    activity_window: string;
  };
}
export interface LedgerStatus {
  available: boolean;
  accounts?: number;
}

// Format financial strings exactly. JavaScript floats never determine displayed money.
// An amount in its own currency, to two decimals, without going through a float.
export function amount(value: string | null | undefined, currency: string): string {
  const text = usd(value);
  return text === "—" ? text : text.replace("$", "") + " " + currency;
}

// A dollar figure in another currency at the given rate (units of it per dollar), as an exact decimal.
export function convert(value: unknown, rate: unknown): string | null {
  const number = /^-?\d+(?:\.\d+)?$/;
  if (typeof value !== "string" || typeof rate !== "string") return null;
  if (!number.test(value) || !number.test(rate) || value.length > 160 || rate.length > 40)
    return null;
  const parts = (text: string) => {
    const negative = text.startsWith("-");
    const [whole, fraction = ""] = (negative ? text.slice(1) : text).split(".");
    return { negative, digits: BigInt(whole + fraction), scale: fraction.length };
  };
  const a = parts(value);
  const b = parts(rate);
  const scale = a.scale + b.scale;
  const digits = (a.digits * b.digits).toString().padStart(scale + 1, "0");
  const text = scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits;
  return (a.negative !== b.negative && a.digits * b.digits !== 0n ? "-" : "") + text;
}

export function usd(value: unknown): string {
  if (typeof value !== "string" || !/^-?\d+(?:\.\d+)?$/.test(value) || value.length > 160)
    return "—";
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = (negative ? value.slice(1) : value).split(".");
  const padded = fraction.padEnd(3, "0");
  let cents = BigInt(whole) * 100n + BigInt(padded.slice(0, 2));
  if (Number(padded[2]) >= 5) cents += 1n;
  const integer = (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative && cents !== 0n ? "-" : ""}$${integer}.${(cents % 100n).toString().padStart(2, "0")}`;
}

// Shares are ratios, not money, so plain number formatting is acceptable here.
export function percent(share: string | null | undefined): string {
  if (share == null || !/^-?\d+(?:\.\d+)?$/.test(share)) return "—";
  return `${(Number(share) * 100).toFixed(2)}%`;
}

export function ownedAccounts(context: Context): Account[] {
  return context.overview.accounts.filter(
    (account) => account.included && account.enabled && account.ownership === "owned",
  );
}

export async function readAsset<T>(
  path:
    | "context"
    | "attribution"
    | "wealthfolio/status"
    | "history"
    | `history?interval=${"1h" | "4h" | "1d" | "1M"}`
    | "trades?days=365"
    | "yields"
    | "finance"
    | "spending",
  signal: AbortSignal,
): Promise<T> {
  // Relative on purpose: the page carries a <base> for the path it is mounted under.
  const response = await fetch(`api/assets/${path}`, {
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });
  if (response.status === 401) {
    window.location.assign(new URL("login", document.baseURI).href);
    throw new Error("登录已过期");
  }
  if (!response.ok) throw new Error("数据暂不可用，稍后重试");
  return response.json() as Promise<T>;
}

const CAPITAL_CURRENCIES = ["USD", "CAD", "CNY", "HKD"];
// "CNY 1,902,186.24" or "HKD 1503602.85; USD 118843.50" as the rows to file; "" is none. A minus sign
// means more came out than went in. Throws with what to fix.
export function parseCapital(
  text: string,
  note = "",
): { currency: string; amount: string; note: string }[] {
  const rows: { currency: string; amount: string; note: string }[] = [];
  for (const part of text.split(/[;；\n]+/)) {
    const piece = part.trim();
    if (!piece) continue;
    const found = /^([A-Za-z]{3})\s*[:：]?\s*(-?[\d,，]+(?:\.\d+)?)$/.exec(piece);
    const currency = found?.[1].toUpperCase() ?? "";
    const amount = found?.[2].replace(/[,，]/g, "") ?? "";
    if (!found || !CAPITAL_CURRENCIES.includes(currency) || !/[1-9]/.test(amount))
      throw new Error(
        "格式：币种 金额，例如 CNY 1902186.24；多个币种用分号隔开（币种：CNY CAD USD HKD）",
      );
    if (rows.some((row) => row.currency === currency)) throw new Error("每个币种只填一次");
    rows.push({ currency, amount, note: note.trim() });
  }
  return rows;
}
// The same rows as typed, to show again in the box.
export function capitalText(rows: { currency: string; amount: string }[] | undefined): string {
  return (rows ?? []).map((row) => `${row.currency} ${row.amount}`).join("; ");
}
// File an account's net deposits (replacing what was filed; [] clears them).
export async function saveCapital(
  connection_id: string,
  capital: { currency: string; amount: string; note: string }[],
): Promise<void> {
  const response = await fetch("api/assets/connections/" + encodeURIComponent(connection_id), {
    method: "PATCH",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ capital }),
  });
  if (!response.ok)
    throw new Error("累计入金需为「币种 金额」，币种 CNY CAD USD HKD，金额不能为 0");
}
