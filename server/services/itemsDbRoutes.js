import { Router } from "express";
import protectRoute from "../middelware/protectRoute.js";
import MarketSnapshotItem from "../models/MarketSnapshotItem.model.js";

const router = Router();

function lc(v) {
  return String(v ?? "").trim().toLowerCase();
}

function isKnifeLikeName(name = "") {
  const n = lc(name);
  return (
    n.includes("★") ||
    /karambit|bayonet|butterfly|daggers|shadow daggers|ursus|stiletto|talon|navaja|gut|falchion|bowie|huntsman|m9|classic knife|knife/i.test(
      name
    )
  );
}

router.get("/ping", (_req, res) => res.json({ ok: true, route: "itemsDbRoutes" }));

router.get("/search", protectRoute, async (req, res, next) => {
  try {
    const q = String(req.query.q ?? "");
    const category = String(req.query.category ?? "");
    const minDiscountPct = req.query.minDiscountPct ?? "";
    const minPrice = req.query.minPrice ?? "";
    const maxPrice = req.query.maxPrice ?? "";
    const limit = Math.min(Number(req.query.limit ?? 50), 200);
    const skip = Math.max(Number(req.query.skip ?? 0), 0);
    const sort = String(req.query.sort ?? "-discountPct");

    const filter = {};

    // text search אם יש q
    if (q.trim()) {
      filter.$text = { $search: q.trim() };
    }

    // מחיר coins
    const minP = minPrice === "" ? null : Number(minPrice);
    const maxP = maxPrice === "" ? null : Number(maxPrice);
    if (minP != null && !Number.isNaN(minP)) filter.priceCoins = { ...(filter.priceCoins || {}), $gte: minP };
    if (maxP != null && !Number.isNaN(maxP)) filter.priceCoins = { ...(filter.priceCoins || {}), $lte: maxP };

    const minD = minDiscountPct === "" ? null : Number(minDiscountPct);
    if (minD != null && !Number.isNaN(minD)) filter.discountPct = { $gte: minD };

    let query = MarketSnapshotItem.find(filter);

    // category=knife על בסיס name/type/category
    if (lc(category) === "knife") {
      // אין לנו categoryKey ב-DB כרגע, אז נעשה סינון “knife-like”
      // (אפשר לשדרג בהמשך לשדה categoryKey במודל)
      // נעשה את זה בפוסט-פילטר כדי לא להסתבך באגרגציה
    } else if (category) {
      const c = lc(category);
      query = query.where({
        $or: [
          { category: new RegExp(c, "i") },
          { type: new RegExp(c, "i") },
        ],
      });
    }

    // sort
    const dir = sort.startsWith("-") ? -1 : 1;
    const key = sort.replace("-", "");
    query = query.sort({ [key]: dir });

    const total = await MarketSnapshotItem.countDocuments(filter);
    let items = await query.skip(skip).limit(limit);

    if (lc(category) === "knife") {
      items = items.filter((it) => isKnifeLikeName(it.name) || lc(it.type).includes("knife") || lc(it.category).includes("knife"));
    }

    res.json({
      ok: true,
      items,
      meta: { total, skip, limit },
    });
  } catch (e) {
    next(e);
  }
});

export default router;
