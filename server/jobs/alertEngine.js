// server/jobs/alertEngine.js
import WatchItem from "../models/watchItem.models.js";
import AlertState from "../models/AlertState.js";
import { emitPriceAlert } from "../socket/socket.js";

// ⬅️ שלב ראשון: סימולציה מחיר (אחר כך מחליפים ל-EMPIRE API)
async function getCurrentPriceForItem(itemId) {
  // TODO: להחליף לשליפה אמיתית מה-API שלך
  // עכשיו סתם "זז" קצת כדי לראות התראות
  const base = 100 + (Number(itemId) % 50);
  const noise = (Math.random() - 0.5) * 10;
  return Math.max(1, +(base + noise).toFixed(2));
}

function shouldNotify({ watch, priceNow, prevPrice }) {
  // 1) יעד מחיר
  if (typeof watch.targetPrice === "number" && priceNow <= watch.targetPrice) {
    return { reason: "targetPrice" };
  }

  // 2) ירידה באחוזים מהמחיר האחרון שראינו (prevPrice)
  if (typeof watch.minDropPct === "number" && prevPrice && prevPrice > 0) {
    const dropPct = ((prevPrice - priceNow) / prevPrice) * 100;
    if (dropPct >= watch.minDropPct) return { reason: "minDropPct", dropPct: +dropPct.toFixed(2) };
  }

  // 3) ירידה בסכום מוחלט
  if (typeof watch.minDropAbs === "number" && prevPrice) {
    const dropAbs = prevPrice - priceNow;
    if (dropAbs >= watch.minDropAbs) return { reason: "minDropAbs", dropAbs: +dropAbs.toFixed(2) };
  }

  return null;
}

export const startAlertEngine = ({ intervalMs = 3000 } = {}) => {
  console.log("🟧 alertEngine running every", intervalMs, "ms");

  const timer = setInterval(async () => {
    try {
      const watchItems = await WatchItem.find({}).lean();
      if (!watchItems.length) return;

      for (const watch of watchItems) {
        const userId = watch.userId;
        const itemId = watch.itemId;

        // cooldown
        const cooldownMin = watch.cooldownMin ?? 5;
        if (watch.lastNotifiedAt) {
          const ms = Date.now() - new Date(watch.lastNotifiedAt).getTime();
          if (ms < cooldownMin * 60_000) continue;
        }

        // מצב קודם
        const state = await AlertState.findOne({ itemId }).lean();
        const prevPrice = state?.lastPrice ?? null;

        const priceNow = await getCurrentPriceForItem(itemId);

        // עדכון state תמיד
        await AlertState.updateOne(
          { itemId },
          { $set: { name: watch.name, lastPrice: priceNow, lastSeenAt: new Date() } },
          { upsert: true }
        );

        const decision = shouldNotify({ watch, priceNow, prevPrice });
        if (!decision) continue;

        // שליחת התראה
        const payload = {
          id: `al-${Date.now()}-${itemId}`,
          userId,
          itemId,
          name: watch.name,
          image: watch.image || "https://placehold.co/64x64",
          priceNow,
          targetPrice: watch.targetPrice,
          dropPct: decision.dropPct ?? null,
          reason: decision.reason,
        };

        emitPriceAlert(payload);

        // עדכון זמן התראה אחרון ב-watchItem
        await WatchItem.updateOne(
          { _id: watch._id },
          { $set: { lastNotifiedAt: new Date() } }
        );
      }
    } catch (err) {
      console.log("❌ alertEngine error:", err?.message || err);
    }
  }, intervalMs);

  return () => clearInterval(timer);
};
