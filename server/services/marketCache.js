// server/services/marketCache.js
import { fetchMarket } from "../controllers/empire.controllers.js";

/**
 * Market Cache (in-memory)
 * - Fast upsert via Map index
 * - Supports single page refresh and deep refresh (all pages)
 * - Query helpers: q/category/minPrice/maxPrice/minDiscountPct/sort/limit/skip
 *
 * Notes:
 * - priceCoins is canonical (0.35)
 * - cache has a CAP (default 5000) so broad refresh can actually keep thousands
 */

const DEFAULT_MAX_CACHE_ITEMS = Number(process.env.MARKET_CACHE_MAX || 5000);

let cache = { items: [], updatedAt: 0, meta: {} };

/** index: itemId -> position in cache.items */
let index = new Map();

/** single-flight refresh guard */
let refreshing = null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now();

function safeStr(x) {
  return String(x ?? "");
}
function lc(x) {
  return safeStr(x).trim().toLowerCase();
}
function getId(it) {
  return String(it?.itemId ?? it?.item_id ?? it?.id ?? "");
}

/** Detect "knife" even if the word knife doesn't appear (★ Karambit, etc.) */
function isKnifeLikeName(name = "") {
  const n = lc(name);
  return (
    n.includes("★") ||
    /karambit|bayonet|butterfly|daggers|shadow daggers|ursus|stiletto|talon|navaja|gut|falchion|bowie|huntsman|m9|classic knife|knife/i.test(
      name
    )
  );
}

/** Compute stable category key used for filtering */
function computeCategoryKey({ name, type, category }) {
  const n = safeStr(name);
  const t = lc(type);
  const c = lc(category);

  if (isKnifeLikeName(n) || t.includes("knife") || c.includes("knife")) return "knife";
  if (t.includes("sticker") || lc(n).startsWith("sticker |")) return "sticker";
  if (t.includes("smg")) return "smg";
  if (t.includes("shotgun")) return "shotgun";
  if (t.includes("rifle")) return "rifle";
  if (t.includes("pistol")) return "pistol";
  if (t.includes("sniper")) return "sniper";
  return "other";
}

/**
 * ✅ Normalize into stable shape
 * IMPORTANT:
 * - priceCoins MUST always be coins (0.28)
 * - priceCents MUST always be cents int (28)
 */
function normalizeItem(it) {
  const itemId = it?.itemId ?? it?.item_id ?? it?.id;

  const name =
    it?.name ??
    it?.market_name ??
    it?.marketName ??
    it?.market_hash_name ??
    "";

  const rawCategory = it?.category ?? "";
  const rawType = it?.type ?? "";

  const priceCoins = Number.isFinite(Number(it?.priceCoins))
    ? Number(it.priceCoins)
    : Number.isFinite(Number(it?.priceCents))
      ? Number(it.priceCents) / 100
      : Number.isFinite(Number(it?.price))
        ? Number(it.price)
        : 0;

  const suggestedCoins = Number.isFinite(Number(it?.suggestedCoins))
    ? Number(it.suggestedCoins)
    : Number.isFinite(Number(it?.suggestedCents))
      ? Number(it.suggestedCents) / 100
      : priceCoins;

  const priceCents = Number.isFinite(Number(it?.priceCents))
    ? Number(it.priceCents)
    : Math.round(priceCoins * 100);

  const suggestedCents = Number.isFinite(Number(it?.suggestedCents))
    ? Number(it.suggestedCents)
    : Math.round(suggestedCoins * 100);

  const discountPct = Number.isFinite(Number(it?.discountPct))
    ? Number(it.discountPct)
    : 0;

  const image =
    it?.image ||
    it?.icon ||
    it?.icon_url ||
    it?.iconUrl ||
    it?.image_url ||
    "";

  const category = rawCategory || rawType || "";
  const categoryKey = computeCategoryKey({ name, type: rawType, category: rawCategory });

  return {
    ...it,
    itemId,
    name,
    category,
    type: rawType,
    image,

    priceCoins,
    priceCents,
    suggestedCoins,
    suggestedCents,
    discountPct,

    categoryKey,
    _rawCategory: rawCategory,
    _rawType: rawType,
  };
}

/** Safe: always returns an array */
function toArrayItems(resp) {
  return Array.isArray(resp?.items) ? resp.items : [];
}

/** rebuild Map index from current items */
function rebuildIndex() {
  index = new Map();
  for (let i = 0; i < cache.items.length; i++) {
    const id = getId(cache.items[i]);
    if (id) index.set(id, i);
  }
}

/** enforce cap and rebuild index if needed */
function enforceCap(maxItems = DEFAULT_MAX_CACHE_ITEMS) {
  const cap = Math.max(100, Number(maxItems) || DEFAULT_MAX_CACHE_ITEMS);
  if (cache.items.length <= cap) return;

  cache.items = cache.items.slice(0, cap);
  rebuildIndex();
}

/** meta helper */
function patchMeta(extra = {}) {
  cache.meta = {
    ...(cache.meta || {}),
    ...extra,
    cached: cache.items.length,
    rawCount: cache.items.length,
  };
}

export function getMarketCache() {
  return cache;
}

export function resetMarketCache() {
  cache = { items: [], updatedAt: 0, meta: {} };
  index = new Map();
  refreshing = null;
}

/**
 * Upsert single item into cache (fast).
 * - newest first (unshift)
 * - updates Map indices
 * - applies CAP
 */
export function upsertIntoCache(rawItem, { maxItems = DEFAULT_MAX_CACHE_ITEMS } = {}) {
  const item = normalizeItem(rawItem);
  const id = getId(item);
  if (!id) return null;

  const hit = index.get(id);

  if (hit === undefined) {
    // insert at front
    cache.items.unshift(item);

    // update all indices (+1) — cheap enough for cap 5000; ok.
    for (const [k, v] of index.entries()) index.set(k, v + 1);
    index.set(id, 0);
  } else {
    // update in place
    cache.items[hit] = { ...cache.items[hit], ...item };
  }

  cache.updatedAt = now();
  enforceCap(maxItems);
  patchMeta({ updatedAt: cache.updatedAt });

  return item;
}

export function removeFromCache(itemId) {
  const id = String(itemId || "");
  if (!id) return;

  const hit = index.get(id);
  if (hit === undefined) return;

  cache.items.splice(hit, 1);
  rebuildIndex();
  cache.updatedAt = now();
  patchMeta({ updatedAt: cache.updatedAt });
}

/**
 * Refresh single page (fast).
 * ✅ DOES NOT overwrite cache.items
 * ✅ only upserts page=1 items
 */
export async function refreshMarketCache({ appId = 730, perPage = 100 } = {}) {
  if (refreshing) return refreshing;

  refreshing = (async () => {
    const resp = await fetchMarket({
      appId,
      page: 1,
      perPage,
      includeAuctions: true,
      buyNowOnly: false,

      // ✅ להביא יקרים למעלה (כמו market-live)
      order: "market_value",
      sort: "desc",
    });

    // ✅ fetchMarket כבר מחזיר items אחרי normalizeItem
    const list = Array.isArray(resp?.items) ? resp.items : [];
    for (const it of list) upsertIntoCache(it);

    // keep previous meta (scans/version/etc) but update basics
    const prev = cache.meta || {};
    cache.meta = {
      ...(resp?.meta || {}),
      ...prev,
      pagesLoaded: Math.max(Number(prev.pagesLoaded || 1), 1),
      perPage,
      deep: Boolean(prev.deep),
      warning: null,
      receivedType: Array.isArray(resp?.items) ? "array" : typeof resp?.items,
      cached: cache.items.length,

      // ✅ rawCount צריך להיות כמה הבאת מה-upstream עכשיו
      rawCount: list.length,
    };

    return cache;
  })().finally(() => {
    refreshing = null;
  });

  return refreshing;
}


/**
 * Deep refresh all pages with 429 backoff.
 * ✅ Does NOT replace the array at the end with "all"
 * ✅ Upserts page by page so we keep growing + CAP
 */
export async function refreshMarketCacheAllPages({
  appId = 730,
  perPage = 100,
  maxPages = 200,
  startDelayMs = 650,
  minDelayMs = 250,
  maxDelayMs = 5000,
  maxItems = DEFAULT_MAX_CACHE_ITEMS,
} = {}) {
  if (refreshing) return refreshing;

  refreshing = (async () => {
    const delayRef = { ms: startDelayMs };
    let page = 1;

    let firstPageFirstId = null;
    let repeatedPageGuardHits = 0;
    let pagesLoaded = 0;

    while (page <= maxPages) {
      let resp;

      while (true) {
        try {
          resp = await fetchMarket({
            appId,
            page,
            perPage,
            includeAuctions: true,
            buyNowOnly: false,
          });
          delayRef.ms = Math.max(minDelayMs, Math.floor(delayRef.ms * 0.9));
          break;
        } catch (e) {
          if (e?.response?.status === 429) {
            delayRef.ms = Math.min(maxDelayMs, Math.floor(delayRef.ms * 2));
            await sleep(delayRef.ms);
            continue;
          }
          throw e;
        }
      }

      if (!Array.isArray(resp?.items)) {
        patchMeta({
          pagesLoaded,
          perPage,
          deep: true,
          warning: "upstream_items_not_array",
          receivedType: typeof resp?.items,
        });
        return cache;
      }
      const items = resp.items;
      const firstId = items[0]?.itemId ?? items[0]?.id ?? null;


      if (page === 1) firstPageFirstId = firstId;

      // guard: pagination broken (always same page1)
      if (page > 1 && firstId && firstPageFirstId && firstId === firstPageFirstId) {
        repeatedPageGuardHits += 1;
        patchMeta({
          pagesLoaded,
          perPage,
          deep: true,
          warning: "pagination_not_working",
          pagination: {
            firstPageFirstId,
            repeatedFirstId: firstId,
            hits: repeatedPageGuardHits,
          },
        });
        return cache;
      }

      // upsert page items
      for (const it of items) upsertIntoCache(it, { maxItems });

      pagesLoaded = page;

      if (items.length < perPage) break;

      page += 1;
      await sleep(delayRef.ms);
    }

    patchMeta({
      pagesLoaded,
      perPage,
      deep: true,
      warning: null,
    });

    return cache;
  })().finally(() => {
    refreshing = null;
  });

  return refreshing;
}

/**
 * Ensure cache is fresh.
 */
export async function ensureMarketCache({
  appId = 730,
  ttlMs = 60_000,
  deep = false,
  perPage = 100,
  maxPages = 200,
  deepWhen = null,
  ctx = null,
} = {}) {
  const fresh = cache.updatedAt && now() - cache.updatedAt < ttlMs;
  if (fresh) return cache;

  const wantDeep =
    Boolean(deep) ||
    (typeof deepWhen === "function" ? Boolean(deepWhen(ctx)) : false);

  if (wantDeep) {
    return refreshMarketCacheAllPages({ appId, perPage, maxPages });
  }
  return refreshMarketCache({ appId, perPage });
}

/**
 * Search in cache by q
 */
export function searchInCache(q = "") {
  const s = lc(q);
  if (!s) return cache.items;

  return cache.items.filter((it) => {
    const name = lc(it.name);
    const mh = lc(it.market_hash_name);
    const type = lc(it.type);
    const cat = lc(it.category);
    const ck = lc(it.categoryKey);

    if (
      name.includes(s) ||
      mh.includes(s) ||
      type.includes(s) ||
      cat.includes(s) ||
      ck.includes(s)
    ) return true;

    if (s === "knife" && (ck === "knife" || isKnifeLikeName(it.name))) return true;
    return false;
  });
}

/**
 * Query cache with filters + sorting + pagination
 */
export function queryCache({
  q = "",
  category = "",
  minPrice = "",
  maxPrice = "",
  minDiscountPct = "",
  sort = "-discountPct",
  limit = 60,
  skip = 0,
} = {}) {
  let arr = cache.items;

  const s = lc(q);
  if (s) arr = searchInCache(s);

  if (category) {
    const c = lc(category);
    if (c === "knife") {
      arr = arr.filter((it) => it.categoryKey === "knife" || isKnifeLikeName(it.name));
    } else {
      arr = arr.filter((it) => {
        const ck = lc(it.categoryKey);
        if (ck === c) return true;
        const legacy = lc(it.category || it.type || "");
        return legacy.includes(c);
      });
    }
  }

  const minP = minPrice === "" ? null : Number(minPrice);
  const maxP = maxPrice === "" ? null : Number(maxPrice);
  const minD = minDiscountPct === "" ? null : Number(minDiscountPct);

  if (minP != null && !Number.isNaN(minP)) arr = arr.filter((it) => Number(it.priceCoins || 0) >= minP);
  if (maxP != null && !Number.isNaN(maxP)) arr = arr.filter((it) => Number(it.priceCoins || 0) <= maxP);
  if (minD != null && !Number.isNaN(minD)) arr = arr.filter((it) => Number(it.discountPct || 0) >= minD);

  const dir = String(sort).startsWith("-") ? -1 : 1;
  const key = String(sort).replace("-", "");

  arr = [...arr].sort((a, b) => {
    const av = Number(a?.[key] ?? 0);
    const bv = Number(b?.[key] ?? 0);
    if (av < bv) return -1 * dir;
    if (av > bv) return 1 * dir;
    return 0;
  });

  const total = arr.length;
  const sSkip = Number(skip) || 0;
  const sLimit = Math.min(Number(limit) || 60, 500); // hard safety

  return {
    items: arr.slice(sSkip, sSkip + sLimit),
    total,
    updatedAt: cache.updatedAt,
    meta: cache.meta,
  };
}
