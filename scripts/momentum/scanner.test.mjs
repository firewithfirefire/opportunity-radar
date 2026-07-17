import test from "node:test";
import assert from "node:assert/strict";
import { calculateBreadth, evaluateMarket } from "./scanner.mjs";
import { DEFAULT_STRATEGY } from "./strategy.mjs";

test("市场宽度使用当前价相对昨收统计", () => {
  const result = calculateBreadth({
    A: { latestTrade: { p: 11 }, prevDailyBar: { c: 10 } },
    B: { latestTrade: { p: 9 }, prevDailyBar: { c: 10 } },
    C: { latestTrade: { p: 12 }, prevDailyBar: { c: 10 } },
  });
  assert.equal(result.advancers, 2);
  assert.equal(result.decliners, 1);
  assert.equal(result.ratio, 2);
});

test("市场绿色必须同时通过环境项和系统风险检查", () => {
  const snapshots = {
    IWM: { latestTrade: { p: 101 }, prevDailyBar: { c: 100 } },
    SPY: { latestTrade: { p: 100.5 }, prevDailyBar: { c: 100 } },
    A: { latestTrade: { p: 11 }, prevDailyBar: { c: 10 } },
    B: { latestTrade: { p: 11 }, prevDailyBar: { c: 10 } },
    C: { latestTrade: { p: 11 }, prevDailyBar: { c: 10 } },
    D: { latestTrade: { p: 9 }, prevDailyBar: { c: 10 } },
  };
  const minuteBars = {
    IWM: [{ t: "2026-07-16T13:31:00Z", c: 101, v: 100, vw: 100.8 }],
    A: [{ t: "2026-07-16T13:31:00Z", c: 11, v: 100, vw: 10.5 }],
    B: [{ t: "2026-07-16T13:31:00Z", c: 11, v: 100, vw: 10.5 }],
    C: [{ t: "2026-07-16T13:31:00Z", c: 11, v: 100, vw: 10.5 }],
  };
  const previousTop = ["A", "B", "C"].map((symbol) => ({ symbol, close: 10 }));
  const green = evaluateMarket({
    snapshots,
    minuteBars,
    previousTop,
    strategy: DEFAULT_STRATEGY,
    macroSafe: true,
    vix: { rising: false, changePercent: -0.01 },
  });
  assert.equal(green.state, "绿");

  const blocked = evaluateMarket({
    snapshots,
    minuteBars,
    previousTop,
    strategy: DEFAULT_STRATEGY,
    macroSafe: false,
    vix: { rising: false, changePercent: -0.01 },
  });
  assert.equal(blocked.state, "红");
});
