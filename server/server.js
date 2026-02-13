// server/server.js
import "dotenv/config";
import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";

// ROUTES
import debugRoutes from "./routes/debugRoutes.js";
import authRoutes from "./routes/authRoutes.js";
import watchRoutes from "./routes/watchlistRoutes.js";
import itemsRoutes from "./routes/items.Routers.js";
import systemSettingsRoutes from "./routes/SystemSettings.js";
import empireRoutes from "./routes/empireRoutes.js";
import userFilterRoutes from "./routes/userFilterRoutes.js";

// CORE
import connectToMongoDB from "./db/connectToMongooseDB.js";
import { app, server, initSocket } from "./socket/socket.js";
import { startAlertEngine } from "./jobs/alertEngine.js";
import { ensureSystemSettingsDefaults } from "./models/systemSettingsmodels.js";

console.log("✅ server/server.js loaded");

/* ======================
   GLOBAL ERROR HOOKS
====================== */
process.on("unhandledRejection", (err) => console.error("❌ unhandledRejection:", err));
process.on("uncaughtException", (err) => console.error("❌ uncaughtException:", err));

/* ======================
   GRACEFUL SHUTDOWN
====================== */
const shutdown = (signal) => {
  console.log(`🛑 ${signal} received. Shutting down...`);
  server.close(() => {
    console.log("✅ HTTP server closed");
    process.exit(0);
  });
};
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

/* ======================
   MIDDLEWARES
====================== */
app.use(express.json());
app.use(cookieParser());

/**
 * ✅ CORS (אחד בלבד!)
 * - מאפשר Vercel + localhost
 * - תומך ב-cookies/credentials
 */
const allowedOrigins = [
  "https://appcsnt-client.vercel.app",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
];

app.use(
  cors({
    origin: (origin, cb) => {
      // אין origin בד"כ ב-Postman / server-to-server
      if (!origin) return cb(null, true);
      if (allowedOrigins.includes(origin)) return cb(null, true);
      return cb(new Error("CORS blocked: " + origin));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

// ✅ Preflight (מומלץ שיהיה לפני routes)
app.options("*", cors({ credentials: true }));

/* ======================
   HEALTH
====================== */
app.get("/health", (_req, res) => res.json({ ok: true }));
app.get("/api/health", (_req, res) => res.json({ ok: true }));

/* ======================
   ROUTES
====================== */
app.use("/api/debug", debugRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/watch", watchRoutes);
app.use("/api/items", itemsRoutes);
app.use("/api/settings", systemSettingsRoutes);
app.use("/api/empire", empireRoutes);
app.use("/api/user-filters", userFilterRoutes);

console.log("✅ Routes registered:", [
  "/api/debug",
  "/api/auth",
  "/api/watch",
  "/api/items",
  "/api/settings",
  "/api/empire",
  "/api/user-filters",
]);

/* ======================
   404 + ERROR HANDLERS
====================== */
app.use("/api", (req, res) => {
  console.warn("⚠️ API 404:", req.method, req.originalUrl);
  res.status(404).json({ ok: false, error: "API route not found" });
});

app.use((err, _req, res, _next) => {
  console.error("❌ Server error:", err);
  res.status(500).json({ ok: false, error: err?.message || "Server error" });
});

/* ======================
   STARTUP
====================== */
const PORT = Number(process.env.PORT || 5055);

async function start() {
  console.log("⏳ Starting server...");
  console.log("⏳ Connecting to MongoDB...");
  await connectToMongoDB();
  console.log("✅ MongoDB connected");

  await ensureSystemSettingsDefaults();

  console.log("⏳ Initializing Socket...");
  initSocket();
  console.log("✅ Socket initialized");

  console.log("⏳ Starting jobs...");
  startAlertEngine({ intervalMs: 3000 });
  console.log("✅ Jobs started");

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`✅ Server Running on PORT ${PORT}`);
    console.log("🟣 BUILD-ID:", "server.js 2026-02-05 23:xx");
  });
}

start().catch((err) => {
  console.error("❌ Failed to start server:", err);
  process.exit(1);
});
