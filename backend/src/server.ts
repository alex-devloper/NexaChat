import http from "http";
import mongoose from "mongoose";

import app from "./app";
import { connectDB } from "./config/db";
import { PORT } from "./config/env";
import { initSocket } from "./socket";
import { fcmIsConfigured } from "./lib/fcm";
import User from "./models/User";

const RETRY_BASE_MS = 15_000;
const RETRY_MAX_MS = 60_000;

/**
 * A rotating home IP makes MongoDB Atlas refuse connections, and a wrong
 * password fails the same way. Keep retrying so the API recovers by itself
 * once the database is reachable again.
 */
async function waitForDatabase(): Promise<void> {
  let attempt = 0;

  for (;;) {
    attempt += 1;

    try {
      await connectDB();
      return;
    } catch {
      const waitMs = Math.min(RETRY_BASE_MS * attempt, RETRY_MAX_MS);

      console.error(
        `⚠️  MongoDB not reachable (attempt ${attempt}). Retrying in ${
          waitMs / 1000
        }s.\n` +
          `    Fix: MongoDB Atlas → Network Access → "Add Current IP Address" (or 0.0.0.0/0 for local dev).`
      );

      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}

async function start() {
  const server = http.createServer(app);
  initSocket(server);

  // Listen first, connect second. A wrong database password used to keep the
  // port closed, so every request hung and the app only said "login failed".
  await new Promise<void>((resolve) => server.listen(PORT, resolve));

  waitForDatabase().then(async () => {
    // A restart clears the in-memory online list, so old DB flags are stale.
    try {
      await User.updateMany(
        { isOnline: true },
        { $set: { isOnline: false } }
      );
    } catch {
      /* presence will correct itself on the next connect */
    }
    console.log("✅ MongoDB connected");
  });

  console.log(`🚀 NexaChat API + Socket.IO on http://localhost:${PORT}`);

  if ((process.env.STORAGE_DRIVER || "local").toLowerCase() === "local") {
    console.log(
      "ℹ️  Media is stored on this machine (backend/uploads). For hosting use STORAGE_DRIVER=s3 or cloudinary so files survive restarts."
    );
  }

  if (fcmIsConfigured()) {
    console.log("✅ FCM push configured");
  } else {
    console.warn(
      "⚠️  FCM push NOT configured — phone notifications will not be sent. Set FIREBASE_SERVICE_ACCOUNT_JSON."
    );
  }

  // The driver reconnects on its own; we only log so problems are visible.
  mongoose.connection.on("disconnected", () => {
    console.warn("⚠️  MongoDB disconnected — reconnecting…");
  });

  mongoose.connection.on("reconnected", () => {
    console.log("✅ MongoDB reconnected — calls and messages are live again");
  });
}

start().catch((err) => {
  console.error("❌ Server failed to start:", (err as Error).message);
  process.exit(1);
});
