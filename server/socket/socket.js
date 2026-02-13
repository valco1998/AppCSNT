// server/socket/socket.js
import http from "http";
import express from "express";
import { Server } from "socket.io";

export const app = express();
export const server = http.createServer(app);

let io = null;

export const initSocket = () => {
  if (io) return io;

  io = new Server(server, {
    cors: {
      origin: ["http://localhost:5173", "http://127.0.0.1:5173"],
      credentials: true,
      methods: ["GET", "POST"],
    },
  });

  io.on("connection", (socket) => {
    console.log("✅ socket connected:", socket.id);

    socket.on("join_user", (userId) => {
      // חשוב: אם נשלח אובייקט בטעות, נהפוך למחרוזת
      const id = typeof userId === "string" ? userId : userId?._id || userId?.id;
      if (!id) return;

      const room = `user:${id}`;
      socket.join(room);
      console.log("📌 joined room:", room);
    });

    socket.on("disconnect", (reason) => {
      console.log("❌ socket disconnected:", reason);
    });
  });

  return io;
};

export const getIO = () => {
  if (!io) throw new Error("Socket.io not initialized yet. Call initSocket() first.");
  return io;
};

// ✅ שולח רק למשתמש
export const emitPriceAlert = (payload) => {
  const io = getIO();
  const userId = payload.userId;
  if (!userId) return;

  io.to(`user:${userId}`).emit("price_alert", {
    ...payload,
    createdAt: payload.createdAt || new Date().toISOString(),
  });
};
