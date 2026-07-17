export const SCANNER_STRATEGY_VERSION = "2.3";

export const DEFAULT_STRATEGY = Object.freeze({
  version: SCANNER_STRATEGY_VERSION,
  accountCash: 268,
  buyFee: 8,
  roundTripFees: 16,
  minimumShares: 10,
  preferredPriceMin: 5,
  preferredPriceMax: 20,
  volumeRatioMin: 1.3,
  averageAmplitudeMin: 0.05,
  maxOpeningGap: 0.1,
  breadthGreen: 1.2,
  breadthRed: 0.8,
  iwmLagLimit: 0.005,
  strongCarryMinimum: 3,
  hotGroupMinimumPeers: 3,
  hotGroupMinimumDays: 2,
});

function numberFrom(text, pattern, fallback, warnings, label, transform = Number) {
  const match = text.match(pattern);
  if (!match) {
    warnings.push(`未从Google文档解析到${label}，暂用扫描器内置值 ${fallback}`);
    return fallback;
  }
  const value = transform(match[1]);
  if (!Number.isFinite(value)) {
    warnings.push(`${label}格式异常，暂用扫描器内置值 ${fallback}`);
    return fallback;
  }
  return value;
}

export function parseStrategyDocument(text) {
  const warnings = [];
  const normalized = String(text || "").replace(/\u00a0/g, " ");
  const version = normalized.match(/5条军规[^\n]*版本\s*([0-9]+(?:\.[0-9]+)?)/)?.[1] || "未知";

  const accountCash = numberFrom(
    normalized,
    /\$\s*([0-9]+(?:\.[0-9]+)?)\s*账户/,
    DEFAULT_STRATEGY.accountCash,
    warnings,
    "账户资金",
  );
  const buyFee = numberFrom(
    normalized,
    /扣除\s*\$\s*([0-9]+(?:\.[0-9]+)?)\s*买入手续费/,
    DEFAULT_STRATEGY.buyFee,
    warnings,
    "单次买入手续费",
  );
  const minimumShares = numberFrom(
    normalized,
    /至少能买\s*([0-9]+)\s*股/,
    DEFAULT_STRATEGY.minimumShares,
    warnings,
    "最低股数",
  );
  const volumeRatioMin = numberFrom(
    normalized,
    /20日均量\s*[×xX*]\s*([0-9]+(?:\.[0-9]+)?)\s*倍/,
    DEFAULT_STRATEGY.volumeRatioMin,
    warnings,
    "放量倍数",
  );
  const averageAmplitudeMin = numberFrom(
    normalized,
    /日均振幅\s*>\s*([0-9]+(?:\.[0-9]+)?)\s*%/,
    DEFAULT_STRATEGY.averageAmplitudeMin,
    warnings,
    "日均振幅",
    (value) => Number(value) / 100,
  );
  const maxOpeningGap = numberFrom(
    normalized,
    /(?:高开|涨幅)[^\n]{0,20}<\s*([0-9]+(?:\.[0-9]+)?)\s*%/,
    DEFAULT_STRATEGY.maxOpeningGap,
    warnings,
    "最大开盘缺口",
    (value) => Number(value) / 100,
  );

  return {
    ...DEFAULT_STRATEGY,
    version,
    accountCash,
    buyFee,
    orderCash: accountCash - buyFee,
    minimumShares,
    volumeRatioMin,
    averageAmplitudeMin,
    maxOpeningGap,
    compatible: version === SCANNER_STRATEGY_VERSION,
    warnings,
  };
}
