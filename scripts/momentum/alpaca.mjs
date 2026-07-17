const DATA_BASE = "https://data.alpaca.markets";
const TRADING_BASE = process.env.ALPACA_TRADING_BASE_URL || "https://paper-api.alpaca.markets";

function credentials() {
  const key = process.env.ALPACA_API_KEY_ID;
  const secret = process.env.ALPACA_API_SECRET_KEY;
  if (!key || !secret) throw new Error("缺少 ALPACA_API_KEY_ID 或 ALPACA_API_SECRET_KEY");
  return { key, secret };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function apiFetch(base, path, params = {}, attempt = 0) {
  const { key, secret } = credentials();
  const url = new URL(path, base);
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(name, String(value));
  }
  const response = await fetch(url, {
    headers: {
      "APCA-API-KEY-ID": key,
      "APCA-API-SECRET-KEY": secret,
      accept: "application/json",
    },
  });
  if ((response.status === 429 || response.status >= 500) && attempt < 4) {
    await sleep(750 * 2 ** attempt);
    return apiFetch(base, path, params, attempt + 1);
  }
  if (!response.ok) {
    throw new Error(`Alpaca API失败 ${response.status} ${url.pathname}: ${await response.text()}`);
  }
  return response.json();
}

export function getClock() {
  return apiFetch(TRADING_BASE, "/v2/clock");
}

export async function getTradableAssets() {
  const assets = await apiFetch(TRADING_BASE, "/v2/assets", {
    status: "active",
    asset_class: "us_equity",
  });
  return assets.filter((asset) =>
    asset.tradable &&
    ["NASDAQ", "NYSE", "AMEX", "ARCA", "BATS"].includes(asset.exchange) &&
    !asset.symbol.includes("/") &&
    !/\b(?:ETF|ETN|Fund|Warrant|Right|Unit)\b/i.test(asset.name || "")
  );
}

export function getMovers(top = 50) {
  return apiFetch(DATA_BASE, "/v1beta1/screener/stocks/movers", { top });
}

export function getMostActives(top = 50) {
  return apiFetch(DATA_BASE, "/v1beta1/screener/stocks/most-actives", { top, by: "volume" });
}

export function getNews(symbols, start, end) {
  return apiFetch(DATA_BASE, "/v1beta1/news", {
    symbols: symbols.join(","),
    start,
    end,
    limit: 50,
    sort: "desc",
    include_content: true,
    exclude_contentless: true,
  });
}

function chunks(items, size) {
  const output = [];
  for (let index = 0; index < items.length; index += size) output.push(items.slice(index, index + size));
  return output;
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

export async function getSnapshots(symbols, feed) {
  const batches = chunks(symbols, 250);
  const responses = await mapLimit(batches, 4, (batch) => apiFetch(DATA_BASE, "/v2/stocks/snapshots", {
    symbols: batch.join(","),
    feed,
  }));
  return Object.assign({}, ...responses);
}

async function getBarsBatch(symbols, options) {
  const merged = {};
  let pageToken;
  do {
    const response = await apiFetch(DATA_BASE, "/v2/stocks/bars", {
      symbols: symbols.join(","),
      timeframe: options.timeframe,
      start: options.start,
      end: options.end,
      limit: 10000,
      adjustment: options.adjustment || "all",
      feed: options.feed,
      sort: "asc",
      page_token: pageToken,
    });
    for (const [symbol, bars] of Object.entries(response.bars || {})) {
      merged[symbol] = [...(merged[symbol] || []), ...bars];
    }
    pageToken = response.next_page_token;
  } while (pageToken);
  return merged;
}

export async function getBars(symbols, options) {
  const batches = chunks(symbols, options.chunkSize || 150);
  const responses = await mapLimit(batches, options.concurrency || 3, (batch) => getBarsBatch(batch, options));
  const merged = {};
  for (const response of responses) {
    for (const [symbol, bars] of Object.entries(response)) {
      merged[symbol] = [...(merged[symbol] || []), ...bars];
    }
  }
  return merged;
}
