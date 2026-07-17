import test from "node:test";
import assert from "node:assert/strict";
import { parseStrategyDocument } from "./strategy.mjs";

test("从最新版文档文字解析关键一枪流参数", () => {
  const strategy = parseStrategyDocument(`
    二、选股条件｜5条军规（版本2.3·市场环境开关/权重/全资金版）
    $268账户扣除$8买入手续费后，至少能买10股。
    成交量 > 20日均量 × 1.3倍，日均振幅 > 5%。
    未大幅高开（涨幅<10%）。
  `);
  assert.equal(strategy.version, "2.3");
  assert.equal(strategy.orderCash, 260);
  assert.equal(strategy.minimumShares, 10);
  assert.equal(strategy.volumeRatioMin, 1.3);
  assert.equal(strategy.averageAmplitudeMin, 0.05);
  assert.equal(strategy.maxOpeningGap, 0.1);
  assert.equal(strategy.compatible, true);
});

test("文档版本变化时失败关闭", () => {
  const strategy = parseStrategyDocument("5条军规（版本2.4）");
  assert.equal(strategy.version, "2.4");
  assert.equal(strategy.compatible, false);
});
