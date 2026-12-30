import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Portfolio } from "./portfolio";
import type { Account, Context } from "./client";

function context(): Context {
  const owned: Account = {
    id: "owned",
    label: "My Binance",
    provider: "binance",
    ownership: "owned",
    enabled: true,
    included: true,
    stale: false,
    status: "ready",
    error_code: null,
    snapshot: {
      net_usd: "123.45",
      source_time: "2026-10-05T12:00:00Z",
      holdings: [
        {
          asset: "btc",
          symbol: "BTC",
          quantity: "1",
          usd_value: "123.45",
          scope: "spot",
          kind: "token",
        },
      ],
      positions: [],
      balances_complete: true,
      missing: [],
    },
  };
  return {
    overview: {
      known_net_usd: "123.45",
      included_accounts: 1,
      valued_accounts: 1,
      complete: true,
      accounts: [
        owned,
        { ...owned, id: "watch", label: "Other wallet", ownership: "watch", included: false },
      ],
      issues: [],
      as_of: "2026-10-05T12:00:00Z",
    },
    allocation: {
      holdings_usd: "123.45",
      by_platform: [{ provider: "binance", accounts: 1, usd: "123.45", share: "1.0000" }],
      by_realm: [
        {
          realm: "crypto",
          usd: "123.45",
          share: "0.8000",
          accounts: [{ account: "My Binance", provider: "binance", usd: "123.45" }],
        },
        {
          realm: "traditional",
          usd: "30.86",
          share: "0.2000",
          accounts: [{ account: "My IBKR", provider: "ibkr", usd: "30.86" }],
        },
      ],
      by_asset: [
        {
          asset: "btc",
          symbol: "BTC",
          class: "major",
          quantity: "1",
          usd: "123.45",
          share: "1.0000",
          sources: [
            {
              account: "My Binance",
              provider: "binance",
              scope: "spot",
              quantity: "1",
              usd: "123.45",
            },
          ],
        },
      ],
      by_class: [{ class: "major", usd: "123.45", share: "1.0000" }],
      by_denomination: [
        {
          denomination: "HKD",
          usd: "300",
          share: "0.7500",
          classes: [{ class: "securities", usd: "300" }],
          items: [{ symbol: "1 A", usd: "300" }],
        },
        {
          denomination: "crypto",
          usd: "100",
          share: "0.2500",
          classes: [{ class: "major", usd: "100" }],
          items: [{ symbol: "BTC", usd: "100" }],
        },
      ],
      unpriced: [],
      observations: [{ kind: "asset_concentration", subject: "BTC", share: "1.0000" }],
    },
    recent_events: [],
    reconciliation: {
      observed_change_usd: "23.45",
      daily_pnl_usd: null,
      reason: "资金流不是收益",
      activity_window: "测试窗口",
    },
  };
}

describe("private Portfolio", () => {
  it("keeps the real daily card mounted when API money has a numeric type", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              url.endsWith("wealthfolio/status")
                ? { available: false }
                : url.endsWith("history")
                  ? {
                      points: [
                        {
                          date: "2026-10-05",
                          net_usd: "123.45",
                          change_usd: 20,
                          valued_accounts: 1,
                          complete: true,
                        },
                      ],
                      included_accounts: 1,
                      note: "测试日线",
                    }
                  : context(),
            ),
            { status: 200 },
          ),
        ),
      ),
    );
    render(<Portfolio />);
    await screen.findByText("My Binance");
    const card = screen.getByRole("button", { name: "查看今日净值变化明细" });
    expect(card).toHaveTextContent("—");
    expect(screen.getByRole("heading", { name: "Portfolio" })).toBeVisible();
  });
  it("keeps authoritative balances available when the ledger fails, without including watch wallets or inventing profit", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.endsWith("wealthfolio/status")) return Promise.reject(new Error("ledger offline"));
        return Promise.resolve(new Response(JSON.stringify(context()), { status: 200 }));
      }),
    );
    render(<Portfolio />);
    await screen.findByText("My Binance");
    expect(screen.queryByText("Other wallet")).not.toBeInTheDocument();
    expect(screen.getByText("暂不可计算")).toBeInTheDocument();
    expect(screen.getAllByText("$123.45")).toHaveLength(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "隐藏金额" }));
    await waitFor(() => expect(screen.queryByText("$123.45")).not.toBeInTheDocument());
    expect(screen.queryByText("My Binance")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "My Binance 明细" })).not.toBeInTheDocument();
  });

  it("renders external names as text and preserves the last snapshot after a failed refresh", async () => {
    const data = context();
    const label = '<img src=x onerror="alert(1)">';
    data.overview.accounts[0].label = label;
    let failed = false;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (failed) return Promise.reject(new Error("network failed"));
        return Promise.resolve(
          new Response(
            JSON.stringify(url.endsWith("wealthfolio/status") ? { available: false } : data),
            { status: 200 },
          ),
        );
      }),
    );
    const { container } = render(<Portfolio />);
    await screen.findByText(label);
    expect(container.querySelector("img")).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "刷新" })).toBeEnabled());
    failed = true;
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await screen.findByRole("alert");
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getAllByText("$123.45")).toHaveLength(2);
  });

  it("shows allocation as shares of observed holdings and keeps the history a balance series", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        const body = url.endsWith("wealthfolio/status")
          ? { available: true, accounts: 1 }
          : url.endsWith("history")
            ? {
                points: [
                  { date: "2026-10-04", net_usd: "100", valued_accounts: 1, complete: true },
                  { date: "2026-10-05", net_usd: "123.45", valued_accounts: 1, complete: true },
                ],
                included_accounts: 1,
                note: "净资产历史包含充值、提现和行情变化，不代表投资收益。",
              }
            : context();
        return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
      }),
    );
    render(<Portfolio />);
    expect(await screen.findByRole("img", { name: "净资产历史曲线" })).toBeTruthy();
    expect(screen.getByText(/不代表投资收益/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "资产分布" }));
    expect(await screen.findByText(/BTC 占已估值持仓 100.00%/)).toBeTruthy();
    // One view at a time: the pie by category first, the others on request.
    expect(screen.getByRole("img", { name: "资产大类占比" })).toBeTruthy();
    // Pointing at a category lists what is in it.
    fireEvent.mouseEnter(screen.getByRole("button", { name: /主流币/ }));
    expect(screen.getByText(/BTC \$123\.45/)).toBeTruthy();
    expect(screen.getAllByText("主流币").length).toBeGreaterThan(0);
    expect(screen.queryByText("Binance 1 个账户")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "按币种" }));
    expect(screen.getByRole("img", { name: "币种占比" })).toBeTruthy();
    fireEvent.mouseEnter(screen.getByRole("button", { name: /港元资产/ }));
    expect(screen.getByText(/股票与证券合计 \$300\.00/)).toBeTruthy();
    // A click holds the slice: passing over another on the way to the list
    // changes nothing, and leaving the chart does not clear it.
    fireEvent.click(screen.getByRole("button", { name: /港元资产/ }));
    fireEvent.mouseEnter(screen.getByRole("button", { name: /加密货币/ }));
    fireEvent.mouseLeave(screen.getByRole("img", { name: "币种占比" }).parentElement!);
    expect(screen.getByText(/股票与证券合计 \$300\.00/)).toBeTruthy();
    expect(screen.getByText(/已固定/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /港元资产/ }));
    expect(screen.queryByText(/已固定/)).toBeNull();
    fireEvent.mouseEnter(screen.getByRole("button", { name: /港元资产/ }));
    expect(screen.getByText(/1 A \$300\.00/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "按平台" }));
    expect(screen.getAllByText("Binance 1 个账户").length).toBeGreaterThan(0);
    fireEvent.mouseEnter(screen.getByRole("button", { name: /Binance\s1 个账户/ }));
    expect(screen.getByText(/My Binance \$123\.45/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "加密 vs 现实资产" }));
    expect(screen.getByRole("img", { name: "加密与现实资产占比" })).toBeTruthy();
    fireEvent.mouseEnter(screen.getByRole("button", { name: /^现实资产/ }));
    expect(screen.getByText(/IBKR 盈透 My IBKR \$30\.86/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "跨账户合并持仓" }));
    // The merged view leads with each asset's share and where it is held.
    expect(screen.getByRole("img", { name: "各资产占比" })).toBeTruthy();
    fireEvent.mouseEnter(screen.getByRole("button", { name: /^BTC/ }));
    expect(screen.getByText(/My Binance \$123\.45/)).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索资产" }), {
      target: { value: "eth" },
    });
    expect(screen.getByText(/0 \/ 1 行/)).toBeTruthy();
  });

  it("shows grouped accounts as one row that opens to its members", async () => {
    const data = context();
    const main = data.overview.accounts[0];
    const sub = { ...main, id: "sub", label: "OKX sub", group: "OKX" };
    data.overview.accounts = [{ ...main, label: "OKX main", group: "OKX" }, sub];
    data.groups = [
      {
        name: "OKX",
        accounts: ["owned", "sub"],
        included_accounts: 2,
        net_usd: "246.90",
        complete: true,
      },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify(url.endsWith("wealthfolio/status") ? { available: false } : data),
            { status: 200 },
          ),
        ),
      ),
    );
    render(<Portfolio />);
    expect(await screen.findByText("$246.90")).toBeTruthy();
    expect(screen.getByText("2 个账户")).toBeTruthy();
    expect(screen.queryByText("OKX sub")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /OKX/ }));
    expect(await screen.findByText("OKX sub")).toBeTruthy();
    expect(screen.getByText("OKX main")).toBeTruthy();
  });

  it("opens an account to its positions, cash and leverage", async () => {
    const data = context();
    const account = data.overview.accounts[0];
    account.label = "IBKR";
    account.provider = "ibkr";
    account.snapshot!.missing = ["valued_at_last_close"];
    account.snapshot!.holdings = [
      {
        asset: "ibkr:stk:1",
        symbol: "AAPL",
        quantity: "10",
        usd_value: "180",
        scope: "stk",
        kind: "token",
      },
      {
        asset: "ibkr:cash",
        symbol: "USD",
        quantity: "-56.55",
        usd_value: "-56.55",
        scope: "cash",
        kind: "token",
      },
    ];
    data.account_summaries = {
      owned: {
        net_usd: "123.45",
        cash_usd: "-56.55",
        invested_usd: "180",
        gross_exposure_usd: "180",
        borrowed_usd: "56.55",
        leverage: "1.46",
      },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify(url.endsWith("wealthfolio/status") ? { available: false } : data),
            { status: 200 },
          ),
        ),
      ),
    );
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "IBKR 明细" }));
    expect(await screen.findByText("1.46×")).toBeTruthy();
    expect(screen.getByText("AAPL")).toBeTruthy();
    expect(screen.getByText("$56.55")).toBeTruthy();
    expect(screen.getAllByText("-$56.55").length).toBe(2);
    expect(screen.getByText(/价格仍为上一交易日收盘价/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "IBKR 明细" }));
    await waitFor(() => expect(screen.queryByText("1.46×")).toBeNull());
  });

  it("shows what the owner put into an account next to its net assets, and files a change", async () => {
    const data = context();
    data.account_summaries = {
      owned: {
        net_usd: "123.45",
        cash_usd: "0",
        invested_usd: "123.45",
        gross_exposure_usd: "123.45",
        borrowed_usd: "0",
        leverage: "1.00",
      },
    };
    // A loss against HK$1,000 and US$50 reported in: $128.21 + $50 = $178.21 at 7.8, so -$54.76 now.
    data.capital_in = {
      owned: {
        items: [
          { currency: "HKD", amount: "1000", note: "合计，不是逐笔" },
          { currency: "USD", amount: "50", note: "" },
        ],
        usd: "178.21",
        gain_usd: "-54.76",
      },
    };
    const sent: { url: string; body: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (init?.method === "PATCH") sent.push({ url, body: init.body as string });
        return Promise.resolve(
          new Response(
            JSON.stringify(url.endsWith("wealthfolio/status") ? { available: false } : data),
            { status: 200 },
          ),
        );
      }),
    );
    vi.stubGlobal(
      "prompt",
      vi.fn((question: string) => (question.startsWith("备注") ? "合计" : "HKD 2,000; USD 50")),
    );
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "My Binance 明细" }));
    expect(await screen.findByText("累计入金")).toBeTruthy();
    expect(screen.getByText("$178.21")).toBeTruthy();
    expect(screen.getByText("净值 − 累计入金")).toBeTruthy();
    expect(screen.getByText("-$54.76").className).toContain("text-red-600");
    expect(screen.getByText(/1,000.00 HKD/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "修改" }));
    await waitFor(() => expect(sent.length).toBe(1));
    expect(sent[0].url).toBe("api/assets/connections/owned");
    expect(JSON.parse(sent[0].body)).toEqual({
      capital: [
        { currency: "HKD", amount: "2000", note: "合计" },
        { currency: "USD", amount: "50", note: "合计" },
      ],
    });
  });

  it("shows no deposits line for an account none were reported for", async () => {
    const data = context();
    data.account_summaries = {
      owned: {
        net_usd: "123.45",
        cash_usd: "0",
        invested_usd: "123.45",
        gross_exposure_usd: "123.45",
        borrowed_usd: "0",
        leverage: "1.00",
      },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify(url.endsWith("wealthfolio/status") ? { available: false } : data),
            { status: 200 },
          ),
        ),
      ),
    );
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "My Binance 明细" }));
    expect(await screen.findByText("现金与稳定币")).toBeTruthy();
    expect(screen.queryByText("累计入金")).toBeNull();
    expect(screen.queryByText("净值 − 累计入金")).toBeNull();
  });

  it("shows what was bought and sold per instrument, and whose profit figure it is", async () => {
    const data = context();
    const trades = {
      total: 1,
      fills: [
        {
          connection_id: "owned",
          account: "My Binance",
          source_id: "fill:1",
          occurred_at: "2026-10-05T12:00:00Z",
          asset: "BTCUSDT",
          amount: "-0.50000000",
          price: "60000.10",
          quote: "USDT",
          fee: "3",
          pnl: "125.5",
          scope: "linear",
        },
      ],
      summary: [
        {
          connection_id: "owned",
          account: "My Binance",
          instrument: "BTCUSDT",
          scope: "linear",
          quote: "USDT",
          fills: 2,
          first: "2026-10-01T12:00:00Z",
          last: "2026-10-05T12:00:00Z",
          bought: "0.5",
          average_buy: "59749.1",
          sold: "0.5",
          average_sell: "60000.1",
          net_position: "0",
          average_cost: null,
          fees: "6",
          realized: "125.5",
          basis: "source",
        },
      ],
    };
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        asked.push(url);
        return Promise.resolve(
          new Response(
            JSON.stringify(
              url.endsWith("wealthfolio/status")
                ? { available: false }
                : url.includes("trades")
                  ? trades
                  : data,
            ),
            { status: 200 },
          ),
        );
      }),
    );
    const tradeReads = () => asked.filter((url) => url.includes("trades")).length;
    render(<Portfolio />);
    // A year of fills is not read with the page: only when its tab is opened.
    const tradesTab = await screen.findByRole("button", { name: "交易流水" });
    expect(tradeReads()).toBe(0);
    fireEvent.click(tradesTab);
    expect(await screen.findByText("125.50 USDT（平台）")).toBeTruthy();
    expect(tradeReads()).toBe(1);
    // Looking at another tab and coming back does not read them again; a refresh does.
    fireEvent.click(screen.getByRole("button", { name: "收益" }));
    fireEvent.click(screen.getByRole("button", { name: "交易流水" }));
    expect(await screen.findByText("125.50 USDT（平台）")).toBeTruthy();
    expect(tradeReads()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: /刷新/ }));
    await waitFor(() => expect(tradeReads()).toBe(2));
    expect(screen.getByText("0.5 @ 59,749.1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "成交明细" }));
    expect(await screen.findByText("60,000.1 USDT")).toBeTruthy();
    expect(screen.getAllByText("卖出").length).toBe(2);
    fireEvent.change(screen.getByRole("combobox", { name: "方向" }), {
      target: { value: "卖出" },
    });
    expect(screen.getByText(/1 \/ 1 行/)).toBeTruthy();
    expect(screen.getByText("125.50 USDT")).toBeTruthy();
  });

  it("says so when the trades could not be read, and reads them again after a refresh", async () => {
    const data = context();
    let fail = true;
    let reads = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("trades")) reads += 1;
        if (url.includes("trades") && fail)
          return Promise.resolve(new Response("{}", { status: 502 }));
        const body = url.endsWith("wealthfolio/status")
          ? { available: false }
          : url.includes("trades")
            ? { total: 0, fills: [], summary: [] }
            : data;
        return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
      }),
    );
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "交易流水" }));
    expect((await screen.findByRole("alert")).textContent).toContain("成交没有读到");
    // The cash movements beside them come with the page and are not held up by the trades.
    fireEvent.click(screen.getByRole("button", { name: "资金流水" }));
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "按标的汇总" }));
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: /刷新/ }));
    await waitFor(() => expect(reads).toBe(2));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("names a disconnected account in the money movements as its fills name it", async () => {
    const data = context();
    // An account disconnected and not added again stays in the overview, and its
    // movements come under its own connection.
    data.overview.accounts.push({
      ...data.overview.accounts[0],
      id: "left",
      label: "Old IBKR",
      provider: "ibkr",
      enabled: false,
      included: false,
      status: "disconnected",
    });
    // A second key to an account already counted is connected, though left out and failing.
    data.overview.accounts.push({
      ...data.overview.accounts[0],
      id: "second",
      label: "Second key",
      included: false,
      status: "error",
    });
    data.overview.issues = [
      { connection_id: "owned", reason: "missing_or_stale_snapshot" },
      { connection_id: "second", reason: "duplicate_account" },
    ];
    const movement = {
      occurred_at: "2026-10-05T12:00:00Z",
      kind: "deposit",
      asset: "USD",
      amount: "100",
      fee: "0",
    };
    data.recent_events = [
      { ...movement, connection_id: "left", source_id: "deposit:1" },
      { ...movement, connection_id: "owned", source_id: "deposit:2" },
      { ...movement, connection_id: "nobody", source_id: "deposit:3" },
    ];
    // The asset service marks the name itself where it sends one.
    const marked = "Old IBKR（已断开）";
    const trades = {
      total: 1,
      fills: [
        {
          connection_id: "left",
          account: marked,
          source_id: "fill:1",
          occurred_at: "2026-10-05T12:00:00Z",
          asset: "AAPL",
          amount: "1",
          price: "180",
          quote: "USD",
          fee: "1",
          pnl: null,
          scope: "stk",
        },
      ],
      summary: [],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              url.endsWith("wealthfolio/status")
                ? { available: false }
                : url.includes("trades")
                  ? trades
                  : data,
            ),
            { status: 200 },
          ),
        ),
      ),
    );
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "交易流水" }));
    fireEvent.click(screen.getByRole("button", { name: "成交明细" }));
    expect(await screen.findByText(marked)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "资金流水" }));
    expect(screen.getByText(marked)).toBeTruthy();
    expect(screen.queryByText("Old IBKR")).toBeNull();
    // A connected account's name is as it was, and so is one the overview does not list.
    expect(screen.getByText("My Binance")).toBeTruthy();
    expect(screen.getByText("未知账户")).toBeTruthy();
    // Pending items are those of connected accounts, so no name there is marked:
    // being left out of the totals or failing to sync is not being disconnected.
    fireEvent.click(screen.getByRole("button", { name: "待处理事项" }));
    expect(screen.getByText("My Binance")).toBeTruthy();
    expect(screen.getByText("Second key")).toBeTruthy();
    expect(screen.queryByText(/已断开/)).toBeNull();
  });

  it("shows net assets in the chosen currency and each day's change on the curve", async () => {
    const data = context();
    data.fx = { USD: "1.000000", CAD: "1.421400" };
    data.net_by_currency = { USD: "123.450000", CAD: "175.471830" };
    const past = {
      points: [
        { date: "2026-10-05", net_usd: "100", valued_accounts: 1, complete: true },
        {
          date: "2026-10-06",
          net_usd: "123.45",
          valued_accounts: 1,
          complete: true,
          change_usd: "23.45",
          change_pct: "23.45",
        },
      ],
      included_accounts: 1,
      note: "不代表投资收益。",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              url.endsWith("wealthfolio/status")
                ? { available: false }
                : url.includes("history")
                  ? past
                  : data,
            ),
            { status: 200 },
          ),
        ),
      ),
    );
    render(<Portfolio />);
    fireEvent.change(await screen.findByRole("combobox", { name: "计价币种" }), {
      target: { value: "CAD" },
    });
    expect((await screen.findAllByText("175.47 CAD")).length).toBeGreaterThan(0);
    expect(screen.getByText("1 USD = 1.4214 CAD")).toBeTruthy();
    // Today's change against yesterday's close heads the page.
    // ... in the currency chosen, as every figure under it is: 23.45 dollars at 1.4214.
    expect(screen.getAllByText("33.33 CAD").length).toBeGreaterThan(0);
    expect(screen.queryByText("$23.45")).toBeNull();
    expect(screen.getByText(/按当前汇率 1 USD = 1.4214 CAD 换算/)).toBeTruthy();
    // The curve and its periods are part of the overview: there is no tab of their own.
    expect(screen.queryByRole("button", { name: "资产曲线" })).toBeNull();
    expect(await screen.findByText("23.45%")).toBeTruthy();
    // The reading follows the pointer: the left edge is the first day.
    const chart = screen.getAllByRole("img", { name: "净资产历史曲线" })[0];
    chart.getBoundingClientRect = () => ({ left: 0, width: 800 }) as DOMRect;
    fireEvent.mouseMove(chart, { clientX: 0 });
    expect(screen.getByText("2026-10-05 收盘")).toBeTruthy();
    fireEvent.mouseLeave(chart);
    expect(screen.getByText("2026-10-06 收盘")).toBeTruthy();
    // Two points are too few to zoom into: scrolling leaves the curve whole.
    fireEvent.wheel(chart, { deltaY: -100, clientX: 400 });
    expect(screen.queryByText(/已放大/)).toBeNull();
    // Other bar sizes are read on request, from the same endpoint.
    fireEvent.click(screen.getByRole("button", { name: "1 小时" }));
    await waitFor(() =>
      expect(
        (fetch as unknown as { mock: { calls: [string][] } }).mock.calls.some(([url]) =>
          url.endsWith("history?interval=1h"),
        ),
      ).toBe(true),
    );
    expect(screen.getAllByText("2026-10-05").length).toBeGreaterThan(0);
  });

  it("lists what earns interest and saves a rate the owner enters", async () => {
    const data = context();
    const income = {
      rows: [
        {
          connection_id: "owned",
          account: "My Binance",
          asset: "USDC",
          scope: "spot",
          class: "stablecoin",
          usd: "1200",
          apy: "5.00",
          source: "auto",
          updated_at: null,
          monthly_usd: "5.00",
        },
      ],
      unset: [
        {
          connection_id: "owned",
          account: "My Binance",
          asset: "USDT",
          scope: "spot",
          class: "stablecoin",
          usd: "300",
        },
      ],
      earning_usd: "1200",
      weighted_apy: "5.00",
      monthly_usd: "5.00",
      yearly_usd: "60.00",
      idle_usd: "300",
    };
    const calls: { url: string; method?: string; body?: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        calls.push({ url, method: init?.method, body: init?.body as string });
        return Promise.resolve(
          new Response(
            JSON.stringify(
              url.endsWith("wealthfolio/status")
                ? { available: false }
                : url.endsWith("yields")
                  ? init?.method === "PUT"
                    ? { ok: true }
                    : income
                  : data,
            ),
            { status: 200 },
          ),
        );
      }),
    );
    vi.stubGlobal("prompt", () => " 4.2% ");
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "收益" }));
    expect((await screen.findAllByText("5.00%")).length).toBe(2);
    expect(screen.getByText("平台")).toBeTruthy();
    expect(screen.getByText("$60.00")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "设置年化" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
    expect(JSON.parse(calls.find((call) => call.method === "PUT")!.body!)).toEqual({
      connection_id: "owned",
      asset: "USDT",
      apy: "4.2",
    });
  });

  it("counts only the part of a holding the owner says earns its rate", async () => {
    const data = context();
    const row = {
      connection_id: "owned",
      account: "My Binance",
      asset: "USDC",
      scope: "spot",
      class: "stablecoin",
      usd: "248000",
      quantity: "248493.1168781",
      earning_usd: "248000",
      limit: null as string | null,
      apy: "5.79",
      source: "manual",
      updated_at: "2026-12-01T00:00:00+00:00",
      monthly_usd: "1196.60",
    };
    const calls: { url: string; method?: string; body?: string }[] = [];
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        calls.push({ url, method: init?.method, body: init?.body as string });
        if (init?.method === "PUT") {
          row.limit = "50000";
          row.earning_usd = "49950";
          row.monthly_usd = "241.01";
        }
        return Promise.resolve(
          new Response(
            JSON.stringify(
              url.endsWith("wealthfolio/status")
                ? { available: false }
                : url.endsWith("yields/limit")
                  ? { ok: true }
                  : url.endsWith("yields")
                    ? {
                        rows: [{ ...row }],
                        unset: [],
                        earning_usd: row.earning_usd,
                        weighted_apy: "5.79",
                        monthly_usd: row.monthly_usd,
                        yearly_usd: "0",
                        idle_usd: "0",
                      }
                    : data,
            ),
            { status: 200 },
          ),
        );
      }),
    );
    vi.stubGlobal("prompt", (message: string) => {
      asked.push(message);
      return " 50,000 ";
    });
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "收益" }));
    // With nothing entered the whole holding earns: 市值 and 计息金额 read the same.
    expect((await screen.findAllByText("$248,000.00")).length).toBe(3);
    fireEvent.click(screen.getByRole("button", { name: "改金额" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
    const sent = calls.find((call) => call.method === "PUT")!;
    expect(sent.url.endsWith("api/assets/yields/limit")).toBe(true);
    expect(JSON.parse(sent.body!)).toEqual({
      connection_id: "owned",
      asset: "USDC",
      quantity: "50000",
    });
    expect(asked[0]).toContain("账户里现在共 248,493.12");
    expect(await screen.findByText("$49,950.00（手填）")).toBeTruthy();
    expect(screen.getAllByText("$241.01").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "改年化" })).toBeTruthy();
  });

  it("shows this year market by market, crypto first, and hides the crypto history for stocks", async () => {
    const data = context();
    const row = (name: string, result: string, parts: Record<string, string>) => ({
      name,
      start_usd: "100",
      added_usd: "-40",
      now_usd: "90",
      result_usd: result,
      parts,
    });
    const long = {
      points: [],
      monthly: [],
      yearly: [],
      destinations: [],
      by_year: [],
      records: [],
      cashout_total_usd: "0",
      kept_usd: "0",
      note: "",
      this_year: {
        year: "2026",
        totals: { crypto: "30", us: "15", cnhk: "-75", all: "-30" },
        rows: [
          { ...row("加密货币", "30", { crypto: "30" }), approximate: true },
          row("IBKR", "20", { us: "20" }),
          row("富途牛牛", "-65", { us: "-5", cnhk: "-60" }),
          row("华泰证券", "-15", { cnhk: "-15" }),
        ],
        missing: ["老虎证券"],
      },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              url.endsWith("wealthfolio/status")
                ? { available: false }
                : url.endsWith("finance")
                  ? long
                  : data,
            ),
            { status: 200 },
          ),
        ),
      ),
    );
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "财务全景" }));
    const crypto = await screen.findByRole("button", { name: /^加密货币/ });
    expect(crypto.getAttribute("aria-pressed")).toBe("true");
    expect(crypto.textContent).toContain("+$30.00 *");
    expect(screen.getByText(/带 \* 的是约数/)).toBeTruthy();
    expect(screen.queryByRole("cell", { name: "IBKR" })).toBeNull();
    expect(screen.getByText("按月")).toBeTruthy();
    expect(screen.getByText(/老虎证券/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^美股/ }));
    expect(screen.getByRole("cell", { name: "IBKR" })).toBeTruthy();
    // Futu's one balance serves two markets: its part shows a result and no balance.
    const part = screen.getByText("富途牛牛（美股部分）").closest("tr")!;
    expect(part.textContent).toBe("富途牛牛（美股部分）-$5.00———");
    expect(screen.queryByText("按月")).toBeNull();
    expect(screen.queryByText(/带 \* 的是约数/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /^A股和港股/ }));
    expect(screen.getByText("富途牛牛（港股部分）").closest("tr")!.textContent).toContain(
      "-$60.00",
    );
    expect(screen.getByText("华泰证券")).toBeTruthy();
    expect(screen.queryByRole("cell", { name: "IBKR" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /^全部/ }));
    expect(screen.getByText("富途牛牛").closest("tr")!.textContent).toBe(
      "富途牛牛-$65.00$100.00-$40.00$90.00",
    );
    expect(screen.getByText("按月")).toBeTruthy();
  });

  it("shows the long view and records a new cash-out", async () => {
    const data = context();
    const long = {
      points: [
        {
          date: "2025-12-31",
          net_usd: "1000",
          cashout_usd: "0",
          generated_usd: "1000",
          source: "manual",
        },
        {
          date: "2026-10-06",
          net_usd: "1500",
          cashout_usd: "575",
          generated_usd: "2075",
          source: "synced",
        },
      ],
      monthly: [],
      yearly: [
        {
          period: "2025",
          close_date: "2025-12-31",
          close_usd: "1000",
          cashout_usd: "0",
          change_usd: null,
          result_usd: null,
          basis_changed: false,
        },
        {
          period: "2026",
          close_date: "2026-10-06",
          close_usd: "1500",
          cashout_usd: "575",
          change_usd: "500",
          result_usd: "1075",
          basis_changed: true,
        },
      ],
      destinations: [
        {
          destination: "china",
          moved_usd: "500",
          share: "0.8696",
          held_usd: "350",
          difference_usd: "-150",
          places: [{ place: "okx", usd: "500" }],
        },
        {
          destination: "card",
          moved_usd: "75",
          share: "0.1304",
          held_usd: null,
          difference_usd: null,
          places: [{ place: "bitget", usd: "75" }],
        },
      ],
      by_year: [{ year: "2026", china: "500", card: "75" }],
      records: [
        {
          id: "abc",
          day: "2026-03-01",
          place: "bitget",
          usd: "75",
          destination: "card",
          note: "订阅年费",
          source: "manual",
        },
      ],
      cashout_total_usd: "575",
      kept_usd: "350",
      note: "历史为手工记录。",
    };
    const calls: { url: string; method?: string; body?: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        calls.push({ url, method: init?.method, body: init?.body as string });
        return Promise.resolve(
          new Response(
            JSON.stringify(
              url.endsWith("wealthfolio/status")
                ? { available: false }
                : url.endsWith("finance")
                  ? long
                  : url.includes("cashouts")
                    ? { ok: true }
                    : data,
            ),
            { status: url.endsWith("cashouts") ? 201 : 200 },
          ),
        );
      }),
    );
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "财务全景" }));
    // The year that spans the switch from hand-kept to synced figures is marked.
    expect(await screen.findByText("$1,075.00 *")).toBeTruthy();
    expect(screen.getByText("$2,075.00")).toBeTruthy();
    expect(screen.getByText("已花掉")).toBeTruthy();
    expect(screen.getByText("-$150.00")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("出金日期"), { target: { value: "2026-10-07" } });
    fireEvent.change(screen.getByLabelText("经由"), { target: { value: "bylls" } });
    fireEvent.change(screen.getByLabelText("美元金额"), { target: { value: "1,200" } });
    fireEvent.change(screen.getByLabelText("去向"), { target: { value: "canada" } });
    fireEvent.change(screen.getByLabelText("备注"), { target: { value: "房租" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    expect(JSON.parse(calls.find((call) => call.method === "POST")!.body!)).toEqual({
      day: "2026-10-07",
      place: "bylls",
      usd: "1200",
      destination: "canada",
      note: "房租",
    });
    // The entries are listed with their notes, and one can be removed after asking.
    // The list opens on the current month; a click on a year in the table opens that year.
    fireEvent.click(screen.getByRole("button", { name: "2026" }));
    expect(screen.getByLabelText<HTMLSelectElement>("明细年份").value).toBe("2026");
    expect(screen.getByLabelText<HTMLSelectElement>("明细月份").value).toBe("");
    expect(screen.getByText("订阅年费")).toBeTruthy();
    // Editing loads the entry into the form and saves it back with a PATCH.
    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    expect(screen.getByLabelText<HTMLInputElement>("出金日期").value).toBe("2026-03-01");
    fireEvent.change(screen.getByLabelText("出金日期"), { target: { value: "2026-03-02" } });
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    const patch = calls.find((call) => call.method === "PATCH")!;
    expect(patch.url.endsWith("cashouts/abc")).toBe(true);
    expect(JSON.parse(patch.body!)).toEqual({
      day: "2026-03-02",
      place: "bitget",
      usd: "75",
      destination: "card",
      note: "订阅年费",
    });
    vi.stubGlobal(
      "confirm",
      vi.fn(() => true),
    );
    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    await waitFor(() =>
      expect(
        calls.some((call) => call.method === "DELETE" && call.url.endsWith("cashouts/abc")),
      ).toBe(true),
    );
  });

  const spendRow = (
    id: string,
    day: string,
    shop: string,
    usd: string,
    category: string,
    tags: { kind: string; value: string }[] = [],
    card = "1861",
  ) => ({
    id,
    day,
    kind: "spend",
    description: shop,
    card,
    usd,
    orig_amount: "28",
    orig_currency: "CAD",
    cashback_usd: "0.6",
    mcc: "",
    status: "CLEARED",
    category,
    owner: "self" as const,
    counted: true,
    tags,
  });
  const stubSpending = (
    spending: object,
    calls: { url: string; method?: string; body?: string }[],
    fx?: Record<string, string>,
  ) => {
    const data = context();
    if (fx) data.fx = fx;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        calls.push({ url, method: init?.method, body: init?.body as string });
        return Promise.resolve(
          new Response(
            JSON.stringify(
              url.endsWith("wealthfolio/status")
                ? { available: false }
                : url.endsWith("spending")
                  ? spending
                  : url.includes("spending/")
                    ? { ok: true }
                    : data,
            ),
            { status: 200 },
          ),
        );
      }),
    );
  };
  const groups = {
    order: ["吃喝", "购物"],
    of: { 餐饮: "吃喝", 超市: "吃喝", 网购: "购物" },
  };

  const totalShown = (text: string) => screen.getByText(text, { selector: "p.text-3xl" });

  it("opens on every year, counts every card and refiles a merchant", async () => {
    const spending = {
      records: [
        spendRow("b", "2026-10-02", "UBER CANADA/UBEREATS", "18", "餐饮"),
        spendRow("c", "2026-10-02", "WEIXIN*Tea", "13", "其他", [], "1153"),
        spendRow("a", "2026-09-30", "AMZN Mktp CA", "20", "网购"),
      ],
      categories: ["网购", "餐饮", "家居", "其他"],
      cards: [],
      topup_check: [
        {
          source: "etherfi",
          month: "2026-10",
          topup_usd: "500.00",
          recorded_usd: "400.00",
          gap_usd: "100.00",
        },
      ],
      cashback_earned_usd: "1.50",
      cashback_claimed_usd: "1.00",
    };
    const calls: { url: string; method?: string; body?: string }[] = [];
    stubSpending(spending, calls);
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "消费" }));
    expect(await screen.findByText("全部年份消费")).toBeTruthy();
    expect(totalShown("$51.00")).toBeTruthy();
    expect(screen.getByText("（对不上）", { exact: false })).toBeTruthy();
    // A merchant is refiled by what the owner types.
    vi.stubGlobal(
      "prompt",
      vi.fn(() => "家居"),
    );
    fireEvent.click(screen.getByRole("button", { name: /消费明细/ }));
    fireEvent.click(screen.getAllByRole("button", { name: "改分类" })[0]);
    await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
    const put = calls.find((call) => call.method === "PUT")!;
    expect(put.url.endsWith("spending/categories")).toBe(true);
    expect(JSON.parse(put.body!)).toEqual({ merchant: "UBER CANADA/UBEREATS", category: "家居" });
  });

  it("narrows from a group to a category to a merchant and clears back", async () => {
    const spending = {
      records: [
        spendRow("b", "2026-10-02", "UBER EATS", "18", "餐饮"),
        spendRow("c", "2026-10-03", "COSTCO", "40", "超市"),
        spendRow("a", "2026-10-04", "AMZN", "20", "网购"),
      ],
      categories: ["网购", "餐饮", "超市"],
      groups,
      cards: [],
      topup_check: [],
      cashback_earned_usd: "0",
      cashback_claimed_usd: "0",
    };
    stubSpending(spending, []);
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "消费" }));
    expect(await screen.findByText("$78.00", { selector: "p.text-3xl" })).toBeTruthy();
    // A group in the split selects its categories; then the split is by category.
    fireEvent.click(screen.getByRole("button", { name: "吃喝" }));
    expect(totalShown("$58.00")).toBeTruthy();
    expect(screen.getByLabelText("类别筛选").textContent).toContain("吃喝");
    fireEvent.click(within(screen.getByLabelText("拆分")).getByRole("button", { name: "超市" }));
    expect(totalShown("$40.00")).toBeTruthy();
    fireEvent.click(within(screen.getByLabelText("拆分")).getByRole("button", { name: "COSTCO" }));
    expect(screen.getByText("商户：COSTCO")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "清除类别和标签" }));
    expect(totalShown("$78.00")).toBeTruthy();
  });

  it("adds up several ticked tags, splits by them and tags a row by hand", async () => {
    const trip = [{ kind: "旅行", value: "纽芬兰自驾" }];
    const spending = {
      records: [
        spendRow("b", "2026-07-13", "TAVERN", "30", "餐饮", trip),
        spendRow("d", "2026-07-14", "WESTJET", "300", "交通出行", [
          ...trip,
          { kind: "出行", value: "飞机" },
        ]),
        spendRow("e", "2026-07-15", "VIA RAIL", "50", "交通出行", [
          { kind: "出行", value: "火车" },
        ]),
        spendRow("a", "2026-07-02", "HOME DINER", "70", "餐饮"),
      ],
      trips: [
        {
          id: "t1",
          name: "纽芬兰自驾",
          start_day: "2026-07-11",
          end_day: "2026-07-20",
          note: "",
          total_usd: "330.00",
          count: 2,
          categories: {},
        },
      ],
      categories: ["餐饮", "交通出行"],
      groups: { order: ["吃喝", "交通与玩乐"], of: { 餐饮: "吃喝", 交通出行: "交通与玩乐" } },
      tag_kinds: [
        { kind: "旅行", source: "trip" },
        { kind: "出行", source: "derived" },
        { kind: "自定义", source: "manual" },
      ],
      cards: [],
      topup_check: [],
      cashback_earned_usd: "0",
      cashback_claimed_usd: "0",
    };
    const calls: { url: string; method?: string; body?: string }[] = [];
    stubSpending(spending, calls);
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "消费" }));
    expect(await screen.findByText("$450.00", { selector: "p.text-3xl" })).toBeTruthy();
    // Ticking the trip keeps its rows; ticking 火车 as well adds those up too.
    fireEvent.click(screen.getByLabelText("标签筛选"));
    fireEvent.click(await screen.findByRole("checkbox", { name: "旅行 纽芬兰自驾" }));
    expect(totalShown("$330.00")).toBeTruthy();
    // A ticked trip turns the breakdown to trips.
    expect(
      within(screen.getByLabelText("拆分"))
        .getByRole("button", { name: "旅行" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    fireEvent.click(screen.getByRole("checkbox", { name: "出行 火车" }));
    expect(totalShown("$380.00")).toBeTruthy();
    // Split by means of transport: the flight on the trip and the train.
    const split = () => within(screen.getByLabelText("拆分"));
    fireEvent.click(split().getByRole("button", { name: "出行" }));
    expect(split().getByRole("button", { name: "飞机" })).toBeTruthy();
    expect(split().getByRole("button", { name: "火车" })).toBeTruthy();
    // Inside 吃喝 only the trip's dinner is left.
    fireEvent.click(split().getByRole("button", { name: "大类" }));
    fireEvent.click(split().getByRole("button", { name: "吃喝" }));
    expect(totalShown("$30.00")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "清除类别和标签" }));
    expect(totalShown("$450.00")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /消费明细/ }));
    // Pinning a row to a trip sends its id and the trip's id.
    vi.stubGlobal(
      "prompt",
      vi.fn(() => "旅行:纽芬兰自驾"),
    );
    fireEvent.click(screen.getAllByRole("button", { name: "标签" }).slice(-1)[0]);
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("trip-marks"))).toBe(true));
    expect(JSON.parse(calls.find((call) => call.url.endsWith("trip-marks"))!.body!)).toEqual({
      txn_id: "a",
      trip: "t1",
    });
    // A name that is not a trip becomes the owner's own tag on that row.
    vi.stubGlobal(
      "prompt",
      vi.fn(() => "礼物"),
    );
    fireEvent.click(screen.getAllByRole("button", { name: "标签" }).slice(-1)[0]);
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("tag-marks"))).toBe(true));
    expect(JSON.parse(calls.find((call) => call.url.endsWith("tag-marks"))!.body!)).toEqual({
      txn_id: "a",
      tag: "礼物",
      on: true,
    });
    // A new trip is posted with its dates.
    fireEvent.click(screen.getByRole("button", { name: "管理旅行" }));
    fireEvent.change(screen.getByLabelText("旅行名称"), { target: { value: "新旅行" } });
    fireEvent.change(screen.getByLabelText("旅行开始日"), { target: { value: "2026-09-01" } });
    fireEvent.change(screen.getByLabelText("旅行结束日"), { target: { value: "2026-09-03" } });
    fireEvent.click(screen.getByRole("button", { name: "新增旅行" }));
    await waitFor(() =>
      expect(calls.some((call) => call.url.endsWith("spending/trips"))).toBe(true),
    );
    expect(JSON.parse(calls.find((call) => call.url.endsWith("spending/trips"))!.body!)).toEqual({
      name: "新旅行",
      start_day: "2026-09-01",
      end_day: "2026-09-03",
      note: "",
    });
  });

  it("ticks one year, several years and back to every year", async () => {
    const spending = {
      records: [
        spendRow("b", "2026-10-02", "UBER EATS", "18", "餐饮"),
        spendRow("a", "2025-09-30", "AMZN", "20", "网购"),
        spendRow("c", "2024-03-01", "COSTCO", "40", "超市"),
      ],
      categories: ["网购", "餐饮", "超市"],
      groups,
      cards: [],
      topup_check: [],
      cashback_earned_usd: "0",
      cashback_claimed_usd: "0",
    };
    stubSpending(spending, []);
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "消费" }));
    expect(await screen.findByText("$78.00", { selector: "p.text-3xl" })).toBeTruthy();
    expect(screen.getByLabelText<HTMLSelectElement>("消费月份").disabled).toBe(true);
    // One year opens its months.
    fireEvent.click(screen.getByLabelText("年份筛选"));
    fireEvent.click(await screen.findByRole("checkbox", { name: "2026 年" }));
    expect(screen.getByText("2026 年消费")).toBeTruthy();
    expect(totalShown("$18.00")).toBeTruthy();
    expect(screen.getByLabelText<HTMLSelectElement>("消费月份").disabled).toBe(false);
    // Two years are added up; months no longer apply.
    fireEvent.click(screen.getByRole("checkbox", { name: "2024 年" }));
    expect(screen.getByText("2024、2026 年消费")).toBeTruthy();
    expect(totalShown("$58.00")).toBeTruthy();
    expect(screen.getByLabelText<HTMLSelectElement>("消费月份").disabled).toBe(true);
    // Clearing the ticks is every year again.
    fireEvent.click(screen.getByRole("button", { name: "清空（看全部年份）" }));
    expect(totalShown("$78.00")).toBeTruthy();
    expect(screen.getByRole("button", { name: "吃喝" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "购物" })).toBeTruthy();
  });

  it("leaves transfers and one-off purchases out of 日常 and says what was left", async () => {
    const spending = {
      records: [
        spendRow("b", "2026-10-02", "UBER EATS", "18", "餐饮"),
        spendRow("c", "2026-10-03", "LAPTOP", "1500", "网购"),
        spendRow("d", "2026-10-04", "E-TRANSFER", "200", "转账"),
      ],
      categories: ["网购", "餐饮", "转账"],
      groups: { order: ["吃喝", "购物", "转账"], of: { 餐饮: "吃喝", 网购: "购物", 转账: "转账" } },
      cards: [],
      topup_check: [],
      cashback_earned_usd: "0",
      cashback_claimed_usd: "0",
    };
    stubSpending(spending, []);
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "消费" }));
    expect(await screen.findByText("$1,718.00", { selector: "p.text-3xl" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "日常" }));
    expect(totalShown("$18.00")).toBeTruthy();
    expect(screen.getByText("日常没算进去的", { exact: false }).textContent).toContain(
      "转账 $200.00（1 笔），单笔超过 $1,000.00 的 $1,500.00（1 笔）",
    );
    fireEvent.click(screen.getByRole("button", { name: "全部" }));
    expect(totalShown("$1,718.00")).toBeTruthy();
  });

  it("sets a running month against the same days of the month before, part by part", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-07T12:00:00"));
    try {
      const spending = {
        records: [
          spendRow("a", "2026-11-03", "UBER EATS", "30", "餐饮"),
          spendRow("b", "2026-10-05", "UBER EATS", "10", "餐饮"),
          spendRow("c", "2026-10-06", "AMZN", "50", "网购"),
          spendRow("d", "2026-10-20", "UBER EATS", "500", "餐饮"),
        ],
        categories: ["网购", "餐饮"],
        groups,
        cards: [],
        topup_check: [],
        cashback_earned_usd: "0",
        cashback_claimed_usd: "0",
      };
      stubSpending(spending, []);
      render(<Portfolio />);
      fireEvent.click(await screen.findByRole("button", { name: "消费" }));
      fireEvent.click(await screen.findByLabelText("年份筛选"));
      fireEvent.click(await screen.findByRole("checkbox", { name: "2026 年" }));
      fireEvent.change(screen.getByLabelText("消费月份"), { target: { value: "11" } });
      expect(totalShown("$30.00")).toBeTruthy();
      // October 20 is past the 7th, so it is not in the comparison.
      expect(screen.getByText("2026-10 同期（1–7 日）：$60.00", { exact: false })).toBeTruthy();
      // Each part carries its own change; 购物 was spent before and not now, so it has no line
      // (a line of $0 with no transactions behind it says nothing).
      const groupsSplit = within(screen.getByLabelText("拆分"));
      expect(groupsSplit.getByText("多 $20.00", { exact: false })).toBeTruthy();
      expect(groupsSplit.queryByText("购物")).toBeNull();
      expect(groupsSplit.queryByText("少 $50.00", { exact: false })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("writes the trend's axis amounts in the currency chosen on the net worth card", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-07T12:00:00"));
    try {
      const spending = {
        records: [
          spendRow("a", "2026-06-10", "WESTJET", "900", "交通出行"),
          spendRow("b", "2026-05-02", "UBER EATS", "100", "餐饮"),
        ],
        categories: ["餐饮", "交通出行"],
        groups: { order: ["吃喝", "交通与玩乐"], of: { 餐饮: "吃喝", 交通出行: "交通与玩乐" } },
        cards: [],
        topup_check: [],
        cashback_earned_usd: "0",
        cashback_claimed_usd: "0",
      };
      stubSpending(spending, [], { USD: "1.000000", CAD: "1.421400" });
      render(<Portfolio />);
      fireEvent.click(await screen.findByRole("button", { name: "消费" }));
      const axis = async () =>
        (await screen.findByRole("img", { name: /每月消费走势/ })).textContent;
      expect(await axis()).toMatch(/\$\d/);
      fireEvent.change(await screen.findByRole("combobox", { name: "计价币种" }), {
        target: { value: "CAD" },
      });
      const text = await axis();
      expect(text).toMatch(/C\$\d/);
      expect(text).not.toMatch(/(^|[^C])\$\d/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a month at once on the trend, opens it and explains it against the usual", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-07T12:00:00"));
    try {
      const months = ["2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05"];
      const spending = {
        records: [
          spendRow("big", "2026-06-10", "WESTJET", "900", "交通出行", [
            { kind: "旅行", value: "纽芬兰自驾" },
          ]),
          spendRow("f6", "2026-06-02", "UBER EATS", "100", "餐饮"),
          ...months
            .reverse()
            .map((key, index) => spendRow(`f${index}`, `${key}-02`, "UBER EATS", "100", "餐饮")),
        ],
        categories: ["餐饮", "交通出行"],
        groups: { order: ["吃喝", "交通与玩乐"], of: { 餐饮: "吃喝", 交通出行: "交通与玩乐" } },
        cards: [],
        topup_check: [],
        cashback_earned_usd: "0",
        cashback_claimed_usd: "0",
      };
      stubSpending(spending, []);
      render(<Portfolio />);
      fireEvent.click(await screen.findByRole("button", { name: "消费" }));
      const chart = await screen.findByRole("img", { name: /每月消费走势/ });
      // The keyboard walks the months; the figure shows straight away.
      fireEvent.keyDown(chart, { key: "ArrowRight" });
      expect(screen.getByRole("status").textContent).toContain("2026-06");
      expect(screen.getByRole("status").textContent).toContain("$1,000.00");
      fireEvent.keyDown(chart, { key: "Enter" });
      expect(screen.getByText("2026 年 6 月消费")).toBeTruthy();
      // The month against the twelve before it (half of them empty); the flight is what grew.
      const why = within(screen.getByLabelText("这个月和平常比"));
      expect(why.getByText("这个月 $1,000.00", { exact: false })).toBeTruthy();
      expect(why.getByText("交通出行")).toBeTruthy();
      expect(why.getByText("多 $900.00")).toBeTruthy();
      expect(why.getByText("这个月的旅行", { exact: false }).textContent).toContain("纽芬兰自驾");
    } finally {
      vi.useRealTimers();
    }
  });

  it("sorts the split by what grew most", async () => {
    const spending = {
      records: [
        spendRow("a", "2026-10-02", "UBER EATS", "300", "餐饮"),
        spendRow("b", "2026-10-03", "AMZN", "500", "网购"),
        spendRow("c", "2026-09-02", "UBER EATS", "100", "餐饮"),
        spendRow("d", "2026-09-03", "AMZN", "450", "网购"),
      ],
      categories: ["网购", "餐饮"],
      groups,
      cards: [],
      topup_check: [],
      cashback_earned_usd: "0",
      cashback_claimed_usd: "0",
    };
    stubSpending(spending, []);
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "消费" }));
    fireEvent.click(await screen.findByLabelText("年份筛选"));
    fireEvent.click(await screen.findByRole("checkbox", { name: "2026 年" }));
    fireEvent.change(screen.getByLabelText("消费月份"), { target: { value: "10" } });
    const names = () =>
      within(screen.getByLabelText("拆分"))
        .getAllByRole("button")
        .map((button) => button.textContent)
        .filter((text) => text === "吃喝" || text === "购物");
    expect(names()).toEqual(["购物", "吃喝"]);
    fireEvent.click(within(screen.getByLabelText("拆分")).getByRole("button", { name: "按变化" }));
    expect(names()).toEqual(["吃喝", "购物"]);
  });

  it("shows the fixed floor, the groups' shares per year and the trips side by side", async () => {
    const spending = {
      records: [
        spendRow("a", "2026-07-14", "WESTJET", "600", "交通出行", [
          { kind: "旅行", value: "纽芬兰自驾" },
        ]),
        spendRow("b", "2026-07-15", "TAVERN", "60", "餐饮", [
          { kind: "旅行", value: "纽芬兰自驾" },
        ]),
        spendRow("c", "2026-08-02", "HOTEL", "300", "旅行娱乐", [{ kind: "旅行", value: "泰国" }]),
        spendRow("d", "2026-07-01", "OPENAI", "20", "订阅与软件"),
        spendRow("e", "2025-07-01", "HOME DINER", "40", "餐饮"),
      ],
      trips: [
        {
          id: "t1",
          name: "纽芬兰自驾",
          start_day: "2026-07-11",
          end_day: "2026-07-20",
          note: "",
          total_usd: "660",
          count: 2,
          categories: {},
        },
        {
          id: "t2",
          name: "泰国",
          start_day: "2026-08-01",
          end_day: "2026-08-03",
          note: "",
          total_usd: "300",
          count: 1,
          categories: {},
        },
      ],
      categories: ["餐饮", "交通出行", "旅行娱乐", "订阅与软件"],
      groups: {
        order: ["吃喝", "交通与玩乐", "生活与账单"],
        of: {
          餐饮: "吃喝",
          交通出行: "交通与玩乐",
          旅行娱乐: "交通与玩乐",
          订阅与软件: "生活与账单",
        },
      },
      cards: [],
      topup_check: [],
      cashback_earned_usd: "0",
      cashback_claimed_usd: "0",
    };
    stubSpending(spending, []);
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "消费" }));
    // The floor of fixed spending is in the month's figure on the trend.
    const chart = await screen.findByRole("img", { name: /每月消费走势/ });
    fireEvent.keyDown(chart, { key: "ArrowLeft" });
    expect(screen.getByRole("status").textContent).toContain("2026-07");
    expect(screen.getByRole("status").textContent).toContain("固定 $20.00");
    fireEvent.blur(chart);
    // 构成: one bar a year; pointing at it lists its groups.
    fireEvent.click(within(screen.getByLabelText("消费图")).getByRole("button", { name: "构成" }));
    const mix = within(screen.getByLabelText("消费图"));
    const year2026 = mix.getByRole("img", { name: /^2026 \$980\.00/ });
    fireEvent.focus(year2026);
    expect(mix.getByLabelText("大类构成明细").textContent).toContain("交通与玩乐$900.00");
    fireEvent.click(mix.getByRole("button", { name: "只看吃喝" }));
    expect(totalShown("$100.00")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "清除类别和标签" }));
    fireEvent.click(within(screen.getByLabelText("消费图")).getByRole("button", { name: "走势" }));
    // The breakdown is by group until a trip is ticked, or 旅行 is picked.
    const split = () => within(screen.getByLabelText("拆分"));
    expect(split().getByRole("button", { name: "大类" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(split().getByRole("button", { name: "旅行" }));
    const names = () =>
      split()
        .getAllByRole("button")
        .map((button) => button.textContent)
        .filter((text) => text === "纽芬兰自驾" || text === "泰国");
    expect(names()).toEqual(["纽芬兰自驾", "泰国"]);
    expect(split().getByText(/10 天.每天 \$66\.00/)).toBeTruthy();
    fireEvent.click(split().getByRole("button", { name: "按时间" }));
    expect(names()).toEqual(["泰国", "纽芬兰自驾"]);
    fireEvent.click(split().getByRole("button", { name: "按每天" }));
    expect(names()).toEqual(["泰国", "纽芬兰自驾"]);
    // Ticking every trip turns the chart to one point a trip, against the average trip.
    fireEvent.click(screen.getByLabelText("标签筛选"));
    fireEvent.click(await screen.findByRole("checkbox", { name: "旅行" }));
    const trips = await screen.findByRole("img", { name: /每趟旅行的花费/ });
    fireEvent.keyDown(trips, { key: "ArrowLeft" });
    const tip = screen.getByRole("status").textContent;
    expect(tip).toContain("纽芬兰自驾");
    expect(tip).toContain("2026-07-11 ~ 2026-07-20");
    expect(tip).toContain("比平均多 $180.00（38%）");
    fireEvent.keyDown(trips, { key: "Enter" });
    expect(totalShown("$660.00")).toBeTruthy();
  });

  it("groups the ledger by trip once trips are ticked, folded until opened", async () => {
    const spending = {
      records: [
        spendRow("a", "2026-08-02", "HOTEL BKK", "300", "旅行娱乐", [
          { kind: "旅行", value: "泰国" },
        ]),
        spendRow("b", "2026-07-15", "TAVERN", "60", "餐饮", [
          { kind: "旅行", value: "纽芬兰自驾" },
        ]),
        spendRow("c", "2026-07-14", "WESTJET", "600", "交通出行", [
          { kind: "旅行", value: "纽芬兰自驾" },
        ]),
        spendRow("d", "2026-10-01", "HOME DINER", "40", "餐饮"),
      ],
      trips: [
        {
          id: "t1",
          name: "纽芬兰自驾",
          start_day: "2026-07-11",
          end_day: "2026-07-20",
          note: "",
          total_usd: "660",
          count: 2,
          categories: {},
        },
        {
          id: "t2",
          name: "泰国",
          start_day: "2026-08-01",
          end_day: "2026-08-03",
          note: "",
          total_usd: "300",
          count: 1,
          categories: {},
        },
      ],
      categories: ["餐饮", "交通出行", "旅行娱乐"],
      groups: {
        order: ["吃喝", "交通与玩乐"],
        of: { 餐饮: "吃喝", 交通出行: "交通与玩乐", 旅行娱乐: "交通与玩乐" },
      },
      cards: [],
      topup_check: [],
      cashback_earned_usd: "0",
      cashback_claimed_usd: "0",
    };
    stubSpending(spending, []);
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "消费" }));
    const ledger = () => within(screen.getByLabelText("消费明细"));
    // Folded at first; the triangle opens it.
    expect(ledger().queryByText("HOME DINER")).toBeNull();
    fireEvent.click(ledger().getByRole("button", { name: /消费明细/ }));
    // By month at first: every row is listed.
    expect(ledger().getByRole("button", { name: "按月份" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(ledger().getByText("HOME DINER")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("标签筛选"));
    fireEvent.click(await screen.findByRole("checkbox", { name: "旅行" }));
    // Ticking trips groups it by trip, newest first, each folded.
    expect(ledger().getByRole("button", { name: "按旅行" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    const heads = ledger().getAllByRole("button", { expanded: false });
    expect(heads.map((head) => head.textContent)).toEqual([
      expect.stringContaining("泰国"),
      expect.stringContaining("纽芬兰自驾"),
    ]);
    expect(heads[1].textContent).toContain("2026-07-11 ~ 2026-07-20");
    expect(heads[1].textContent).toContain("$660.00");
    expect(ledger().queryByText("WESTJET")).toBeNull();
    fireEvent.click(heads[1]);
    expect(ledger().getByText("WESTJET")).toBeTruthy();
    // 只看这组 narrows the page to that trip.
    fireEvent.click(ledger().getAllByRole("button", { name: "只看这组" })[0]);
    expect(totalShown("$300.00")).toBeTruthy();
  });

  it("adds up spending by country and city, from trips and from home", async () => {
    const spending = {
      records: [
        {
          ...spendRow("a", "2024-04-22", "XIKEBAO", "100", "餐饮", [
            { kind: "旅行", value: "上海（2024-04）" },
          ]),
          orig_currency: "CNY",
          orig_amount: "720",
        },
        {
          ...spendRow("b", "2023-05-14", "FOMO", "50", "餐饮", [
            { kind: "旅行", value: "上海（2023-05）" },
          ]),
          orig_currency: "CNY",
          orig_amount: "360",
        },
        {
          ...spendRow("c", "2026-08-08", "BKK CAFE", "30", "餐饮", [
            { kind: "旅行", value: "泰国+越南" },
          ]),
          orig_currency: "THB",
          orig_amount: "1000",
        },
        {
          ...spendRow("d", "2026-08-13", "PHO", "20", "餐饮", [
            { kind: "旅行", value: "泰国+越南" },
          ]),
          orig_currency: "VND",
          orig_amount: "500000",
        },
        {
          ...spendRow("e", "2026-09-01", "WUXI NOODLE", "10", "餐饮"),
          orig_currency: "CNY",
          orig_amount: "72",
          source: "alipay",
        },
      ],
      categories: ["餐饮"],
      groups: { order: ["吃喝"], of: { 餐饮: "吃喝" } },
      tag_kinds: [{ kind: "旅行", source: "trip" }],
      cards: [],
      topup_check: [],
      cashback_earned_usd: "0",
      cashback_claimed_usd: "0",
    };
    stubSpending(spending, []);
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "消费" }));
    expect(await screen.findByText("$210.00", { selector: "p.text-3xl" })).toBeTruthy();
    // By country: the trip across two countries splits by currency; home is 中国 too.
    const split = () => within(screen.getByLabelText("拆分"));
    fireEvent.click(split().getByRole("button", { name: "国家" }));
    const line = (name: string) => split().getByRole("button", { name }).closest("li")!.textContent;
    expect(line("中国")).toContain("$160.00");
    expect(line("泰国")).toContain("$30.00");
    expect(line("越南")).toContain("$20.00");
    // Opening 中国 narrows the page to its cities: both Shanghai trips are one city.
    fireEvent.click(split().getByRole("button", { name: "中国" }));
    expect(totalShown("$160.00")).toBeTruthy();
    expect(line("上海")).toContain("$150.00");
    expect(line("无锡（家）")).toContain("$10.00");
    fireEvent.click(split().getByRole("button", { name: "上海" }));
    expect(totalShown("$150.00")).toBeTruthy();
    expect(screen.getByLabelText("地点筛选").textContent).toContain("上海");
  });

  it("shows each group's share as a ring and places a card swipe by its day", async () => {
    const spending = {
      records: [
        {
          ...spendRow("a", "2025-03-02", "SHANGHAI NOODLE", "60", "餐饮", [
            { kind: "旅行", value: "上海（2025-03）" },
          ]),
          orig_currency: "CNY",
          orig_amount: "430",
          source: "alipay",
        },
        {
          ...spendRow("b", "2025-03-02", "BITGET CARD 101500", "30", "网购", [
            { kind: "旅行", value: "上海（2025-03）" },
          ]),
          source: "bitget",
          orig_currency: "USD",
          orig_amount: "30",
        },
        {
          ...spendRow("c", "2025-03-09", "WUXI MARKET", "10", "网购"),
          orig_currency: "CNY",
          orig_amount: "72",
          source: "alipay",
        },
        {
          ...spendRow("d", "2025-03-09", "BITGET CARD 093000", "20", "网购"),
          source: "bitget",
          orig_currency: "USD",
          orig_amount: "20",
        },
      ],
      categories: ["餐饮", "网购"],
      groups,
      tag_kinds: [{ kind: "旅行", source: "trip" }],
      cards: [],
      topup_check: [],
      cashback_earned_usd: "0",
      cashback_claimed_usd: "0",
    };
    stubSpending(spending, []);
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "消费" }));
    expect(await screen.findByText("$120.00", { selector: "p.text-3xl" })).toBeTruthy();
    // 占比: 吃喝 60 of 120 and 购物 60 of 120.
    fireEvent.click(within(screen.getByLabelText("消费图")).getByRole("button", { name: "占比" }));
    const ring = within(screen.getByLabelText("占比明细"));
    expect(ring.getByRole("button", { name: "只看吃喝" }).textContent).toContain("50%");
    expect(ring.getByRole("button", { name: "只看购物" }).textContent).toContain("$60.00");
    // The swipe on a day at home is placed at home, not 不分地点.
    const split = () => within(screen.getByLabelText("拆分"));
    fireEvent.click(split().getByRole("button", { name: "城市" }));
    const line = (name: string) => split().getByRole("button", { name }).closest("li")!.textContent;
    expect(line("无锡（家）")).toContain("$30.00");
    expect(line("上海")).toContain("$90.00");
    expect(split().queryByRole("button", { name: "不分地点" })).toBeNull();
    // Clicking a share narrows the page to that group.
    fireEvent.click(ring.getByRole("button", { name: "只看吃喝" }));
    expect(totalShown("$60.00")).toBeTruthy();
  });

  it("names the card a fee belongs to and splits by card", async () => {
    const spending = {
      records: [
        {
          ...spendRow("a", "2026-07-02", "手续费 7 Eleven", "0.30", "卡费用"),
          card: "plasma",
          source: "plasma",
          label: "手续费 7 Eleven",
        },
        {
          ...spendRow("b", "2026-07-02", "7 Eleven", "12", "超市"),
          card: "plasma",
          source: "plasma",
        },
        {
          ...spendRow("c", "2026-07-03", "ANNUAL FEE", "120", "卡费用"),
          card: "Amex Cobalt",
          source: "amex",
          label: "ANNUAL FEE Amex Cobalt",
        },
      ],
      categories: ["卡费用", "超市"],
      groups: { order: ["吃喝", "生活与账单"], of: { 超市: "吃喝", 卡费用: "生活与账单" } },
      cards: [],
      topup_check: [],
      cashback_earned_usd: "0",
      cashback_claimed_usd: "0",
    };
    stubSpending(spending, []);
    render(<Portfolio />);
    fireEvent.click(await screen.findByRole("button", { name: "消费" }));
    expect(await screen.findByText("$132.30", { selector: "p.text-3xl" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /消费明细/ }));
    // A crypto card's fee says which card it was; a fee already naming its card is left as is.
    expect(screen.getByText("手续费 7 Eleven Plasma 卡")).toBeTruthy();
    expect(screen.getByText("ANNUAL FEE Amex Cobalt")).toBeTruthy();
    const split = () => within(screen.getByLabelText("拆分"));
    fireEvent.click(split().getByRole("button", { name: "卡" }));
    fireEvent.click(split().getByRole("button", { name: "Plasma 卡" }));
    expect(totalShown("$12.30")).toBeTruthy();
    expect(screen.getByText("卡：Plasma 卡")).toBeTruthy();
  });

  it("zooms the curve with the wheel, moves the window and returns to the whole", async () => {
    const data = context();
    const past = {
      points: Array.from({ length: 40 }, (_, index) => ({
        date: `2026-09-${String(index + 1).padStart(2, "0")}`
          .replace("2026-09-3", "2026-10-0")
          .replace("2026-09-4", "2026-10-1"),
        net_usd: String(1000 + index * 10),
        valued_accounts: 1,
        complete: true,
        change_usd: index ? "10" : null,
        change_pct: null,
      })),
      included_accounts: 1,
      note: "",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              url.endsWith("wealthfolio/status")
                ? { available: false }
                : url.includes("history")
                  ? past
                  : data,
            ),
            { status: 200 },
          ),
        ),
      ),
    );
    render(<Portfolio />);
    const chart = await screen.findByRole("img", { name: "净资产历史曲线" });
    const frame = chart.parentElement!.parentElement!;
    frame.getBoundingClientRect = () => ({ left: 0, width: 800 }) as DOMRect;
    expect(screen.getByText(/向上滚动放大/)).toBeTruthy();
    // Scrolling up at the right edge keeps the latest days and drops early ones.
    fireEvent.wheel(frame, { deltaY: -100, clientX: 800 });
    expect(screen.getByText(/已放大：2026-09-09 至 2026-10-10/)).toBeTruthy();
    // Dragging the chart to the right by a quarter of its width brings earlier
    // days in: a quarter of the 31-day window, eight days.
    fireEvent.mouseDown(frame, { clientX: 300 });
    fireEvent.mouseMove(frame, { clientX: 500 });
    fireEvent.mouseUp(frame);
    expect(screen.getByText(/已放大：2026-09-01 至/)).toBeTruthy();
    // Once released, moving the pointer no longer drags.
    fireEvent.mouseMove(frame, { clientX: 100 });
    expect(screen.getByText(/已放大：2026-09-01 至/)).toBeTruthy();
    fireEvent.mouseDown(frame, { clientX: 500 });
    fireEvent.mouseMove(frame, { clientX: 300 });
    fireEvent.mouseUp(frame);
    expect(screen.getByText(/已放大：2026-09-09 至/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "← 往前" }));
    expect(screen.getByText(/已放大：2026-09-01 至/)).toBeTruthy();
    // Scrolling down far enough shows everything again.
    fireEvent.wheel(frame, { deltaY: 100, clientX: 400 });
    fireEvent.wheel(frame, { deltaY: 100, clientX: 400 });
    expect(screen.queryByText(/已放大/)).toBeNull();
  });

  it("draws the page from the context and the daily curve without waiting for the rest", async () => {
    const data = context();
    const past = {
      points: [
        { date: "2026-10-05", net_usd: "100", valued_accounts: 1, complete: true },
        {
          date: "2026-10-06",
          net_usd: "123.45",
          valued_accounts: 1,
          complete: true,
          change_usd: "23.45",
          change_pct: "23.45",
        },
      ],
      included_accounts: 1,
      note: "",
    };
    // The ledger's status, the yields and the long view are asked for and not answered yet.
    const unanswered: (() => void)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        /wealthfolio\/status|yields|finance/.test(url)
          ? new Promise<Response>((answer) =>
              unanswered.push(() =>
                answer(new Response(JSON.stringify({ available: true }), { status: 200 })),
              ),
            )
          : Promise.resolve(
              new Response(JSON.stringify(url.includes("history") ? past : data), { status: 200 }),
            ),
      ),
    );
    render(<Portfolio />);
    await screen.findByText("My Binance");
    expect(screen.getAllByText("$123.45").length).toBeGreaterThan(0);
    expect(screen.getAllByText("$23.45").length).toBeGreaterThan(0);
    expect(screen.getByText(/账本状态读取中/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "刷新中" })).toBeDisabled();
    expect(unanswered).toHaveLength(3);
    unanswered.forEach((answer) => answer());
    expect(await screen.findByText(/Wealthfolio 账本已连接/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "刷新" })).toBeEnabled());
  });

  it("shows nothing of a refresh whose context could not be read", async () => {
    const data = context();
    let failing = false;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.endsWith("wealthfolio/status"))
          return Promise.resolve(
            new Response(JSON.stringify({ available: !failing }), { status: 200 }),
          );
        if (failing && url.endsWith("context")) return Promise.reject(new Error("network failed"));
        return Promise.resolve(new Response(JSON.stringify(data), { status: 200 }));
      }),
    );
    render(<Portfolio />);
    expect(await screen.findByText(/Wealthfolio 账本已连接/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "刷新" })).toBeEnabled());
    failing = true;
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await screen.findByRole("alert");
    await waitFor(() => expect(screen.getByRole("button", { name: "刷新" })).toBeEnabled());
    // The ledger answered "unavailable" in that round; the page keeps what the last whole round showed.
    expect(screen.getByText(/Wealthfolio 账本已连接/)).toBeInTheDocument();
    expect(screen.getByText("My Binance")).toBeInTheDocument();
  });

  it("draws the curve as wide as the space it has and reads the point under the pointer", async () => {
    const data = context();
    const past = {
      points: ["01", "02", "03", "04", "05"].map((day, index) => ({
        date: `2026-10-${day}`,
        net_usd: String(100 + index * 10),
        valued_accounts: 1,
        complete: true,
        change_usd: index ? "10" : null,
        change_pct: null,
      })),
      included_accounts: 1,
      note: "",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              url.endsWith("wealthfolio/status")
                ? { available: false }
                : url.includes("history")
                  ? past
                  : data,
            ),
            { status: 200 },
          ),
        ),
      ),
    );
    // A card 1200 wide whose left edge is 100 from the window's: wider than the 800 the curve was drawn at.
    const laidOut = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockReturnValue({ left: 100, top: 0, width: 1200, height: 256 } as DOMRect);
    try {
      render(<Portfolio />);
      const chart = await screen.findByRole("img", { name: "净资产历史曲线" });
      expect(chart.getAttribute("viewBox")).toBe("0 0 1200 256");
      const line = chart.querySelector("polyline")!.getAttribute("points")!.split(" ");
      // The first point stands at the left margin and the last at the right one: no empty quarter either side.
      expect(line[0].split(",")[0]).toBe("8.0");
      expect(line[line.length - 1].split(",")[0]).toBe("1192.0");
      // Points are 296 apart; the pointer over the third one reads the third day.
      fireEvent.mouseMove(chart, { clientX: 100 + 8 + 296 * 2 });
      expect(screen.getByText("2026-10-03 收盘")).toBeTruthy();
      fireEvent.mouseMove(chart, { clientX: 100 + 8 + 296 * 1 - 100 });
      expect(screen.getByText("2026-10-02 收盘")).toBeTruthy();
      fireEvent.mouseMove(chart, { clientX: 100 });
      expect(screen.getByText("2026-10-01 收盘")).toBeTruthy();
    } finally {
      laidOut.mockRestore();
    }
  });
});
