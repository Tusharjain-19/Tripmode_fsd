import dns from "node:dns";
import mongoose from "mongoose";
import { config } from "./config.js";
import { createMemoryStore } from "./store/memoryStore.js";
import { createMongoStore } from "./store/mongoStore.js";

let activeStore = createMemoryStore();
let storeKind = "memory";

export const store = new Proxy(
  {},
  {
    get(_target, prop) {
      return activeStore[prop];
    },
  },
);

export async function initStore() {
  if (!config.mongoUri) {
    if (config.isProd) {
      throw new Error("MONGODB_URI is required in production");
    }
    if (config.nodeEnv !== "test") {
      console.warn("[DB] Using IN-MEMORY store (dev/demo mode - data resets on restart).");
    }
    activeStore = createMemoryStore();
    storeKind = "memory";
    return storeKind;
  }

  const connectMongo = async () => {
    mongoose.set("strictQuery", true);
    await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 10000 });
    await mongoose.syncIndexes();
  };

  try {
    try {
      await connectMongo();
    } catch (err) {
      const msg = String(err?.message || "");
      if (
        config.mongoUri.startsWith("mongodb+srv://") &&
        /querySrv|ECONNREFUSED|EREFUSED/i.test(msg)
      ) {
        dns.setServers(["8.8.8.8", "1.1.1.1"]);
        await connectMongo();
      } else {
        throw err;
      }
    }
    activeStore = createMongoStore();
    storeKind = "mongo";
    console.log("[DB] Connected to MongoDB:", mongoose.connection.name);
    return storeKind;
  } catch (err) {
    if (config.isProd) {
      throw err;
    }
    console.warn("[DB] MongoDB unavailable, falling back to IN-MEMORY store:", err.message);
    activeStore = createMemoryStore();
    storeKind = "memory";
    return storeKind;
  }
}

export function getStoreKind() {
  return storeKind;
}

export async function closeStore() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
