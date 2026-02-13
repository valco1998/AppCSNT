// server/services/alertRules.js

export function shouldTriggerAlert({ watch, priceNow, lastPrice }) {
  if (typeof watch.targetPrice === "number" && priceNow <= watch.targetPrice) {
    return { ok: true, type: "target_price" };
  }

  if (typeof watch.minDropPct === "number" && lastPrice && lastPrice > 0) {
    const dropPct = ((lastPrice - priceNow) / lastPrice) * 100;
    if (dropPct >= watch.minDropPct) {
      return { ok: true, type: "drop_pct", dropPct: Number(dropPct.toFixed(2)) };
    }
  }

  if (typeof watch.minDropAbs === "number" && lastPrice) {
    const dropAbs = lastPrice - priceNow;
    if (dropAbs >= watch.minDropAbs) {
      return { ok: true, type: "drop_abs", dropAbs: Number(dropAbs.toFixed(2)) };
    }
  }

  return { ok: false };
}

export function buildAlertPayload({ watch, priceNow, lastPrice, decision }) {
  const dropPct =
    lastPrice && lastPrice > 0
      ? Number((((lastPrice - priceNow) / lastPrice) * 100).toFixed(2))
      : null;

  return {
    id: `alert-${Date.now()}-${watch.itemId}`,
    userId: watch.userId,
    itemId: watch.itemId,
    name: watch.name,
    image: watch.image || "https://placehold.co/64x64",
    priceNow,
    targetPrice: watch.targetPrice ?? null,
    dropPct: decision.dropPct ?? dropPct,
    type: decision.type,
    createdAt: new Date().toISOString(),
  };
}

export function makeDedupeKey({ watch, decision, priceNow, lastPrice }) {
  return `${decision.type}:${watch.itemId}:${priceNow}:${lastPrice ?? "na"}`;
}
