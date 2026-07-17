#!/usr/bin/env node
import fs from "node:fs/promises";
import process from "node:process";
import {
  getBars,
  getClock,
  getMostActives,
  getMovers,
  getNews,
  getSnapshots,
  getTradableAssets,
} from "./momentum/alpaca.mjs";
import { appendReportToDocument, readStrategyDocument } from "./momentum/google-docs.mjs";
import {
  buildReport,
  etParts,
  evaluateCandidates,
  evaluateMarket,
  rankPreviousDayGainers,
} from "./momentum/scanner.mjs";
import { parseStrategyDocument, SCANNER_STRATEGY_VERSION } from "./momentum/strategy.mjs";

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const mode = args.get("--mode") || "primary";
const documentId = process.env.GOOGLE_DOC_ID || "1G9Y8nuAzHL-e_L0VKuxhHs7r37j6AEDN95y80QGzf1w";
const feed = (process.env.ALPACA_FEED || "iex").toLowerCase();
const now = new Date();
const today = etParts(now).date;
const dataWarnings = [];

function isoDaysAgo(days) {
  return new Date(now.getTime() - days * 86400000).toISOString();
}

async function fetchNasdaqMetadata() {
  try {
    const response = await fetch("https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=10000&offset=0&download=true", {
      headers: {
        accept: "application/json, text/plain, */*",
        "user-agent": "Mozilla/5.0 momentum-report/1.0",
      },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const rows = (await response.json())?.data?.rows || [];
    return Object.fromEntries(rows.map((row) => [row.symbol, {
      sector: row.sector || "",
      industry: row.industry || "",
    }]));
  } catch (error) {
    dataWarnings.push(`Nasdaq行业数据读取失败：${error.message}；热点项将从严判定`);
    return {};
  }
}

async function macroSafety() {
  try {
    const response = await fetch(`https://api.nasdaq.com/api/calendar/economicevents?date=${today}`, {
      headers: {
        accept: "application/json, text/plain, */*",
        "user-agent": "Mozilla/5.0 momentum-report/1.0",
      },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const rows = (await response.json())?.data?.rows || [];
    const major = /CPI|PPI|GDP|FOMC|Fed|Powell|Payroll|Employment|Jobless|Retail Sales|ISM|Consumer Confidence|Home Sales|Housing Market|NAHB/i;
    const relevant = rows.filter((row) => major.test(`${row.eventName || ""} ${row.name || ""}`));
    const current = etParts(now);
    const currentMinute = current.hour * 60 + current.minute;
    const eventMinute = (row) => {
      const value = `${row.time || row.eventTime || ""}`.trim();
      const match = value.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
      if (!match) return null;
      let hour = Number(match[1]);
      const minute = Number(match[2]);
      const meridiem = match[3]?.toUpperCase();
      if (meridiem === "PM" && hour !== 12) hour += 12;
      if (meridiem === "AM" && hour === 12) hour = 0;
      return hour * 60 + minute;
    };
    for (const row of relevant) {
      const minute = eventMinute(row);
      if (minute == null) continue;
      if (minute > currentMinute) return false;
      if (currentMinute - minute < 15) return false;
    }
    return true;
  } catch (error) {
    dataWarnings.push(`宏观日历读取失败：${error.message}；市场环境不得判定绿色`);
    return null;
  }
}

async function fetchVix() {
  try {
    const response = await fetch("https://cdn.cboe.com/api/global/delayed_quotes/quotes/_VIX.json");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = (await response.json()).data || {};
    const changePercent = Number(data.price_change_percent) / 100;
    return {
      price: Number(data.current_price),
      changePercent: Number.isFinite(changePercent) ? changePercent : null,
      rising: Number.isFinite(changePercent) ? changePercent > 0 : null,
      timestamp: data.last_trade_time || null,
    };
  } catch (error) {
    dataWarnings.push(`Cboe VIX读取失败：${error.message}；系统性风险组合将从严判定`);
    return { price: null, changePercent: null, rising: null, timestamp: null };
  }
}

async function main() {
  const clock = await getClock();
  if (!clock.is_open) {
    console.log(`NYSE/Nasdaq当前未开市，跳过：${clock.timestamp}`);
    return;
  }

  const strategyDocument = await readStrategyDocument(documentId, process.env.GOOGLE_STRATEGY_TAB || "Tab 1");
  const strategy = parseStrategyDocument(strategyDocument.text);
  if (strategy.version !== SCANNER_STRATEGY_VERSION) {
    dataWarnings.push(`检测到策略版本${strategy.version}，扫描器仅支持${SCANNER_STRATEGY_VERSION}；已按失败关闭处理`);
  }
  if (feed !== "sip") {
    dataWarnings.push("当前为IEX单一交易所行情，仅适合观察；确认介入前必须人工核验全市场实时成交量和报价。建议配置SIP权限后将ALPACA_FEED设为sip。");
  }

  const [assets, movers, actives, metadata, macroSafe, vix] = await Promise.all([
    getTradableAssets(),
    getMovers(50),
    getMostActives(50),
    fetchNasdaqMetadata(),
    macroSafety(),
    fetchVix(),
  ]);
  const assetSymbols = assets.map((asset) => asset.symbol);
  const moverSymbols = [
    ...(movers.gainers || []).map((item) => item.symbol),
    ...(actives.most_actives || actives.mostActives || []).map((item) => item.symbol),
  ];
  const candidates = [...new Set(moverSymbols)].filter((symbol) => assetSymbols.includes(symbol)).slice(0, 40);

  const dailyBars = await getBars(assetSymbols, {
    timeframe: "1Day",
    start: isoDaysAgo(45),
    end: now.toISOString(),
    feed,
    chunkSize: 200,
    concurrency: 3,
  });
  const previousTop = rankPreviousDayGainers({ assets, dailyBars, today, strategy });
  const requiredSymbols = [...new Set([...assetSymbols, "IWM", "SPY", ...candidates, ...previousTop.map((item) => item.symbol)])];
  const snapshots = await getSnapshots(requiredSymbols, feed);
  const minuteSymbols = [...new Set(["IWM", "SPY", ...candidates, ...previousTop.map((item) => item.symbol)])];
  const minuteBars = await getBars(minuteSymbols, {
    timeframe: "1Min",
    start: isoDaysAgo(35),
    end: now.toISOString(),
    feed,
    chunkSize: 25,
    concurrency: 2,
  });
  const newsResponse = candidates.length
    ? await getNews(candidates, isoDaysAgo(4), now.toISOString())
    : { news: [] };

  const market = evaluateMarket({
    snapshots,
    minuteBars,
    previousTop,
    strategy,
    macroSafe,
    vix,
  });
  if (feed !== "sip" && market.state === "绿") market.state = "黄";
  if (!strategy.compatible) market.state = "红";

  const evaluated = evaluateCandidates({
    symbols: candidates,
    snapshots,
    minuteBars,
    dailyBars,
    metadata,
    news: newsResponse.news || [],
    today,
    strategy,
    market,
  });
  const report = buildReport({ now, mode, feed, strategy, market, candidates: evaluated, dataWarnings });
  await fs.writeFile("momentum-report.md", `${report}\n`, "utf8");
  console.log(report);

  if (process.env.SKIP_GOOGLE_WRITE !== "1") {
    await appendReportToDocument({
      documentId,
      reportTabTitle: process.env.GOOGLE_REPORT_TAB || "自动扫描报告",
      report,
    });
  }
}

main().catch(async (error) => {
  const failure = [
    `【云端扫描失败｜${new Date().toISOString()}】`,
    `错误：${error.message}`,
    "结论：本次报告无效，不得据此介入。",
  ].join("\n");
  console.error(error.stack || error);
  await fs.writeFile("momentum-report.md", `${failure}\n`, "utf8");
  try {
    if (process.env.SKIP_GOOGLE_WRITE !== "1" && process.env.GOOGLE_SERVICE_ACCOUNT_JSON_BASE64) {
      await appendReportToDocument({
        documentId,
        reportTabTitle: process.env.GOOGLE_REPORT_TAB || "自动扫描报告",
        report: failure,
      });
    }
  } catch (writeError) {
    console.error(`失败报告写入Google文档也失败：${writeError.message}`);
  }
  process.exitCode = 1;
});
