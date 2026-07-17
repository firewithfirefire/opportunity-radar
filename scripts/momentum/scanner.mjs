const POSITIVE_CATALYST = [
  /beat(?:s|ing)? estimates?/i,
  /raises? (?:its )?(?:guidance|outlook)/i,
  /fda (?:approv|clear)/i,
  /awarded? (?:a )?(?:contract|order)/i,
  /strategic (?:partnership|agreement)/i,
  /acqui(?:res|sition)/i,
  /record (?:revenue|sales|orders)/i,
  /超预期|上调指引|获批|重大合同|战略合作|收购/i,
];

const FATAL_NEGATIVE = [
  /delist/i,
  /bankrupt/i,
  /chapter 11/i,
  /accounting fraud/i,
  /sec investigation/i,
  /trading suspension/i,
  /退市|破产|财务造假|监管正式调查|暂停交易/i,
];

const WARNING_NEGATIVE = [
  /registered direct offering/i,
  /public offering/i,
  /reverse stock split/i,
  /going concern/i,
  /atm offering/i,
  /增发|反向拆股|持续经营风险/i,
];

export function etParts(value) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(value));
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    date: `${map.year}-${map.month}-${map.day}`,
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

function barDate(bar) {
  return etParts(bar.t).date;
}

function currentPrice(snapshot) {
  return snapshot?.latestTrade?.p || snapshot?.minuteBar?.c || snapshot?.dailyBar?.c || null;
}

function previousClose(snapshot) {
  return snapshot?.prevDailyBar?.c || null;
}

function dayVwap(bars) {
  let numerator = 0;
  let denominator = 0;
  for (const bar of bars) {
    const volume = Number(bar.v || 0);
    const price = Number(bar.vw || bar.c || 0);
    numerator += price * volume;
    denominator += volume;
  }
  return denominator ? numerator / denominator : null;
}

function sessionWindowBars(bars, cutoffMinute = 41) {
  return bars.filter((bar) => {
    const time = etParts(bar.t);
    const minuteOfDay = time.hour * 60 + time.minute;
    return minuteOfDay >= 570 && minuteOfDay < 570 + cutoffMinute;
  });
}

function groupByDate(bars) {
  const groups = new Map();
  for (const bar of sessionWindowBars(bars)) {
    const date = barDate(bar);
    groups.set(date, [...(groups.get(date) || []), bar]);
  }
  return groups;
}

function sumVolume(bars) {
  return bars.reduce((sum, bar) => sum + Number(bar.v || 0), 0);
}

function average(values) {
  const valid = values.filter(Number.isFinite);
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
}

function dailySeriesBeforeToday(bars, today) {
  return bars.filter((bar) => barDate(bar) < today).sort((a, b) => a.t.localeCompare(b.t));
}

function lastReturns(bars, today, count = 3) {
  const series = dailySeriesBeforeToday(bars, today);
  const returns = [];
  for (let index = Math.max(1, series.length - count); index < series.length; index += 1) {
    returns.push(series[index].c / series[index - 1].c - 1);
  }
  return returns.slice(-count);
}

function averageAmplitude(bars, today, count = 20) {
  const series = dailySeriesBeforeToday(bars, today).slice(-count);
  return average(series.map((bar) => (bar.h - bar.l) / Math.max(bar.c, 0.0001)));
}

function newsForSymbol(news, symbol) {
  return news.filter((item) => (item.symbols || []).includes(symbol));
}

function classifyNews(items) {
  const text = items.map((item) => `${item.headline || ""} ${item.summary || ""} ${item.content || ""}`).join(" ");
  if (FATAL_NEGATIVE.some((pattern) => pattern.test(text))) return { risk: "致命信号", catalyst: false };
  if (WARNING_NEGATIVE.some((pattern) => pattern.test(text))) return { risk: "基本面预警", catalyst: false };
  return {
    risk: "未发现硬排除信号",
    catalyst: POSITIVE_CATALYST.some((pattern) => pattern.test(text)),
  };
}

function pct(value) {
  return Number.isFinite(value) ? `${(value * 100).toFixed(2)}%` : "待确认";
}

function multiple(value) {
  return Number.isFinite(value) ? `${value.toFixed(2)}×` : "待确认";
}

export function rankPreviousDayGainers({ assets, dailyBars, today, strategy }) {
  const rows = [];
  for (const asset of assets) {
    const series = dailySeriesBeforeToday(dailyBars[asset.symbol] || [], today);
    if (series.length < 2) continue;
    const latest = series.at(-1);
    const prior = series.at(-2);
    const change = latest.c / prior.c - 1;
    if (latest.c <= strategy.orderCash / strategy.minimumShares && latest.c >= 0.5 && latest.v > 100000) {
      rows.push({ symbol: asset.symbol, change, close: latest.c });
    }
  }
  return rows.sort((a, b) => b.change - a.change).slice(0, 10);
}

export function calculateBreadth(snapshots) {
  let advancers = 0;
  let decliners = 0;
  for (const snapshot of Object.values(snapshots)) {
    const price = currentPrice(snapshot);
    const prior = previousClose(snapshot);
    if (!price || !prior) continue;
    if (price > prior) advancers += 1;
    if (price < prior) decliners += 1;
  }
  return {
    advancers,
    decliners,
    ratio: decliners ? advancers / decliners : null,
  };
}

export function evaluateMarket({ snapshots, minuteBars, previousTop, strategy, macroSafe, vix }) {
  const iwm = snapshots.IWM;
  const spy = snapshots.SPY;
  const iwmPrice = currentPrice(iwm);
  const spyPrice = currentPrice(spy);
  const iwmReturn = iwmPrice && previousClose(iwm) ? iwmPrice / previousClose(iwm) - 1 : null;
  const spyReturn = spyPrice && previousClose(spy) ? spyPrice / previousClose(spy) - 1 : null;
  const iwmVwap = dayVwap(sessionWindowBars(minuteBars.IWM || []));
  const smallCapPass = Boolean(
    iwmPrice && iwmVwap && iwmPrice > iwmVwap &&
    Number.isFinite(iwmReturn) && Number.isFinite(spyReturn) &&
    iwmReturn - spyReturn >= -strategy.iwmLagLimit,
  );

  const breadth = calculateBreadth(snapshots);
  const breadthPass = Number.isFinite(breadth.ratio) && breadth.ratio >= strategy.breadthGreen;
  let carryCount = 0;
  for (const item of previousTop) {
    const snapshot = snapshots[item.symbol];
    const price = currentPrice(snapshot);
    const bars = sessionWindowBars(minuteBars[item.symbol] || []);
    const vwap = dayVwap(bars);
    if (price && vwap && price > item.close && price > vwap) carryCount += 1;
  }
  const carryPass = carryCount >= strategy.strongCarryMinimum;
  const passed = [smallCapPass, breadthPass, carryPass].filter(Boolean).length;
  const weakIndexBreadth = Boolean(
    Number.isFinite(iwmReturn) && iwmReturn < 0 &&
    Number.isFinite(spyReturn) && spyReturn < 0 &&
    Number.isFinite(breadth.ratio) && breadth.ratio <= strategy.breadthRed,
  );
  const systemicRisk = weakIndexBreadth && vix?.rising === true;
  const riskClear = macroSafe === true && !systemicRisk && !(weakIndexBreadth && vix?.rising == null);
  const hardClose = Boolean(
    Number.isFinite(iwmReturn) && iwmReturn <= -0.01 &&
    iwmPrice && iwmVwap && iwmPrice < iwmVwap &&
    Number.isFinite(breadth.ratio) && breadth.ratio <= strategy.breadthRed,
  );

  let state = "黄";
  if (hardClose || macroSafe === false || systemicRisk || passed === 0) state = "红";
  else if (riskClear && passed >= 2) state = "绿";

  return {
    state,
    smallCapPass,
    breadthPass,
    carryPass,
    carryCount,
    breadth,
    iwmReturn,
    spyReturn,
    iwmAboveVwap: Boolean(iwmPrice && iwmVwap && iwmPrice > iwmVwap),
    macroSafe,
    vix,
    systemicRisk,
    riskClear,
    hardClose,
  };
}

export function evaluateCandidates({
  symbols,
  snapshots,
  minuteBars,
  dailyBars,
  metadata,
  news,
  today,
  strategy,
  market,
}) {
  const base = symbols.map((symbol) => {
    const snapshot = snapshots[symbol];
    const price = currentPrice(snapshot);
    const priorClose = previousClose(snapshot);
    const bars = sessionWindowBars(minuteBars[symbol] || []);
    const grouped = groupByDate(minuteBars[symbol] || []);
    const todayBars = grouped.get(today) || bars.filter((bar) => barDate(bar) === today);
    const priorVolumes = [...grouped.entries()]
      .filter(([date]) => date < today)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-20)
      .map(([, items]) => sumVolume(items));
    const currentVolume = sumVolume(todayBars);
    const baselineVolume = average(priorVolumes);
    const volumeRatio = baselineVolume ? currentVolume / baselineVolume : null;
    const vwap = dayVwap(todayBars);
    const openingPrice = todayBars[0]?.o || snapshot?.dailyBar?.o;
    const openingGap = openingPrice && priorClose ? openingPrice / priorClose - 1 : null;
    const change = price && priorClose ? price / priorClose - 1 : null;
    const amplitude = averageAmplitude(dailyBars[symbol] || [], today);
    const industry = metadata[symbol]?.industry || metadata[symbol]?.sector || "未知行业";
    const relatedNews = newsForSymbol(news, symbol);
    const classification = classifyNews(relatedNews);
    return {
      symbol,
      price,
      priorClose,
      change,
      openingGap,
      currentVolume,
      volumeRatio,
      vwap,
      aboveVwap: Boolean(price && vwap && price > vwap),
      amplitude,
      industry,
      threeDayReturns: lastReturns(dailyBars[symbol] || [], today),
      headline: relatedNews[0]?.headline || "未找到近3日明确新闻",
      ...classification,
    };
  }).filter((item) => item.price && item.price <= strategy.orderCash / strategy.minimumShares);

  const groups = new Map();
  for (const item of base) groups.set(item.industry, [...(groups.get(item.industry) || []), item]);

  return base.map((item) => {
    const peers = groups.get(item.industry) || [];
    let hotDays = 0;
    for (let day = 0; day < 3; day += 1) {
      const positive = peers.filter((peer) => (peer.threeDayReturns.at(-(day + 1)) || -1) > 0).length;
      if (positive >= strategy.hotGroupMinimumPeers) hotDays += 1;
    }
    const groupAverage = average(peers.map((peer) => peer.change));
    const rank = [...peers].sort((a, b) => (b.change || -Infinity) - (a.change || -Infinity))
      .findIndex((peer) => peer.symbol === item.symbol) + 1;
    const volumePass = Number.isFinite(item.volumeRatio) && item.volumeRatio > strategy.volumeRatioMin && item.change > 0;
    const hotPass = item.industry !== "未知行业" && peers.length >= strategy.hotGroupMinimumPeers && hotDays >= strategy.hotGroupMinimumDays;
    const frontPass = hotPass && rank <= 3 && item.change > groupAverage;
    const positionPass = item.price <= strategy.orderCash / strategy.minimumShares && item.amplitude > strategy.averageAmplitudeMin;
    const catalystPass = item.catalyst;
    const gapPass = Number.isFinite(item.openingGap) && item.openingGap < strategy.maxOpeningGap;
    const mandatoryPass = volumePass && hotPass && frontPass && positionPass;
    const riskPass = item.risk !== "致命信号" && item.risk !== "基本面预警";
    const entryConfirmed = market.state === "绿" && mandatoryPass && riskPass && gapPass && item.aboveVwap;
    const score = (volumePass ? 5 : 0) + (hotPass ? 4 : 0) + (frontPass ? 4 : 0) +
      (positionPass ? 3 : 0) + (catalystPass ? 2 : 0);

    return {
      ...item,
      peerCount: peers.length,
      hotDays,
      groupRank: rank,
      volumePass,
      hotPass,
      frontPass,
      positionPass,
      catalystPass,
      gapPass,
      mandatoryPass,
      riskPass,
      entryConfirmed,
      score,
    };
  }).sort((a, b) => Number(b.entryConfirmed) - Number(a.entryConfirmed) || b.score - a.score || (b.change || 0) - (a.change || 0));
}

function mark(value) {
  return value ? "✅" : "❌";
}

export function buildReport({ now, mode, feed, strategy, market, candidates, dataWarnings = [] }) {
  const et = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "America/New_York",
    dateStyle: "medium",
    timeStyle: "short",
    hour12: false,
  }).format(now);
  const cn = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    dateStyle: "medium",
    timeStyle: "short",
    hour12: false,
  }).format(now);
  const eligible = candidates.filter((candidate) => candidate.entryConfirmed);
  const stage = mode === "recheck" ? "10:16条件复核" : "开盘后40分钟初扫";
  const conclusion = !strategy.compatible
    ? `策略版本不兼容：文档为${strategy.version}，扫描器为2.3；停止给出介入结论。`
    : eligible.length
      ? `发现${eligible.length}只完成全部确认的标的：${eligible.map((item) => item.symbol).join("、")}。报告仅作规则筛选，不自动下单。`
      : "没有完成全部确认的标的；继续空仓。";

  const lines = [
    `【${et}｜${stage}｜策略v${strategy.version}】`,
    `北京时间：${cn}｜行情源：Alpaca ${feed.toUpperCase()}｜范围：美股全市场动态初筛（非固定股票池）`,
    `结论：${conclusion}`,
    "",
    "一、市场环境开关",
    `状态：${market.state}｜小盘方向${mark(market.smallCapPass)}（IWM ${pct(market.iwmReturn)} / SPY ${pct(market.spyReturn)} / IWM高于VWAP ${mark(market.iwmAboveVwap)}）`,
    `市场宽度${mark(market.breadthPass)}：上涨${market.breadth.advancers} / 下跌${market.breadth.decliners} / 比值${multiple(market.breadth.ratio)}`,
    `昨日强势股承接${mark(market.carryPass)}：前10中${market.carryCount}只同时高于昨收和当日VWAP`,
    `系统性风险：${market.riskClear ? "通过" : market.systemicRisk ? "指数走弱＋宽度恶化＋VIX上升" : market.macroSafe === false ? "存在重大事件等待期" : "风险数据待确认，因此不能判定绿色"}｜VIX ${market.vix?.changePercent == null ? "待确认" : pct(market.vix.changePercent)}`,
    "",
    "二、候选股军规命中",
  ];

  if (!candidates.length) lines.push("无符合账户价格与基础流动性条件的候选股。");
  for (const item of candidates.slice(0, 8)) {
    const status = item.entryConfirmed ? "确认可介入（仍须人工核验报价）" : item.mandatoryPass ? "观察/买点未完成" : "不介入";
    lines.push(
      `${item.symbol}｜${item.score}/18｜${status}｜现价$${item.price.toFixed(2)}｜当日${pct(item.change)}｜高开${pct(item.openingGap)}`,
      `  放量5 ${mark(item.volumePass)} ${multiple(item.volumeRatio)}；热点4 ${mark(item.hotPass)} ${item.industry}/${item.peerCount}只联动/${item.hotDays}天；前排4 ${mark(item.frontPass)} 排名${item.groupRank}；仓位3 ${mark(item.positionPass)} 振幅${pct(item.amplitude)}；催化2 ${mark(item.catalystPass)}`,
      `  VWAP ${mark(item.aboveVwap)}｜风险：${item.risk}｜新闻：${item.headline}`,
    );
  }

  const warnings = [...strategy.warnings, ...dataWarnings];
  if (warnings.length) {
    lines.push("", "三、数据与风控提示", ...warnings.map((warning) => `- ${warning}`));
  }
  lines.push("", "纪律：任何必选项待确认或未命中均不得介入；本报告不自动交易。", "────────────────────────");
  return lines.join("\n");
}
