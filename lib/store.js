import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, "..");
export const STORAGE_DIR = process.env.STORAGE_DIR
  ? path.resolve(process.env.STORAGE_DIR)
  : ROOT_DIR;
export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(STORAGE_DIR, "data");
export const UPLOADS_DIR = process.env.UPLOADS_DIR
  ? path.resolve(process.env.UPLOADS_DIR)
  : path.join(STORAGE_DIR, "uploads");
const DB_PATH = path.join(DATA_DIR, "db.json");
const SECRET_PATH = path.join(DATA_DIR, ".session_secret");

const DEFAULT_PIN = process.env.OWNER_PIN || "littleloop28";

let writeQueue = Promise.resolve();

function enqueueWrite(task) {
  const next = writeQueue.then(task, task);
  writeQueue = next.catch(() => {});
  return next;
}

export function hashPin(pin, salt = crypto.randomBytes(16).toString("hex")) {
  const derived = crypto.scryptSync(String(pin), salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPin(pin, storedHash) {
  if (!storedHash || !storedHash.includes(":")) return false;
  const [salt, originalHex] = storedHash.split(":");
  const derived = crypto.scryptSync(String(pin), salt, 64);
  const original = Buffer.from(originalHex, "hex");
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

function buildInitialData() {
  const now = new Date().toISOString();
  return {
    settings: {
      studioName: "Little Loop Studio",
      tagline: "Crocheted with Love",
      bio: "Handmade with love & little loops • Made slowly, made specially",
      instagramHandle: "littleloopstudio28",
      ownerEmail: "thelittleloopstudio28@gmail.com",
      smtpHost: process.env.SMTP_HOST || "smtp.gmail.com",
      smtpPort: Number(process.env.SMTP_PORT || 465),
      smtpUser: process.env.SMTP_USER || "thelittleloopstudio28@gmail.com",
      smtpPass: process.env.SMTP_PASS || "",
      upiId: "7569055135@axl",
      upiPayeeName: "Little Loop Studio",
      customQrUrl: "",
      currency: "INR",
      currencySymbol: "₹",
      shippingFee: 0,
      freeShippingAbove: 0,
      shippingNote: "Pan-India shipping available • Handmade to order",
      cancellationPolicy:
        "Orders can be cancelled before crafting or dispatch begins. Once shipped, cancellations are not available.",
      refundPolicy:
        "Prepaid UPI orders cancelled before crafting, or items found unavailable or damaged, are refunded via UPI within 3–5 business days.",
      ownerPinHash: hashPin(DEFAULT_PIN),
    },
    counters: {
      product: 8,
      order: 1001,
      complaint: 101,
      customization: 201,
    },
    products: [
      {
        id: "prod-1",
        title: "Crochet Sunflower Bouquet (4 Stems)",
        category: "Crochet Blooms",
        price: 749,
        description:
          "Hand-crocheted bouquet of four bright golden sunflowers with rich brown centers and leafy green stems. Everlasting blooms that never wilt—perfect for gifting.",
        imageUrl: "/images/products/sunflower-bouquet.jpg",
        images: ["/images/products/sunflower-bouquet.jpg"],
        available: true,
        madeToOrderDays: "4–6 days",
        featured: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "prod-2",
        title: "Daisy & Bow Duckling Plushie",
        category: "Plushies",
        price: 399,
        description:
          "Soft yellow amigurumi duckling finished with a dainty white crochet daisy and pastel pink bow. Cute desk buddy or cozy gift.",
        imageUrl: "/images/products/duckling-plushie.jpg",
        images: ["/images/products/duckling-plushie.jpg"],
        available: true,
        madeToOrderDays: "3–5 days",
        featured: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "prod-3",
        title: "Sunflower AirPods Drawstring Pouch",
        category: "Pouches & Cases",
        price: 349,
        description:
          "Turquoise textured drawstring mini pouch with a bold 3D sunflower motif and sunny yellow ties. Snug fit for AirPods, earbuds, or coins.",
        imageUrl: "/images/products/sunflower-airpods-pouch.jpg",
        images: ["/images/products/sunflower-airpods-pouch.jpg"],
        available: true,
        madeToOrderDays: "2–4 days",
        featured: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "prod-4",
        title: "Peach & Cream Turtle Charm",
        category: "Keychains & Charms",
        price: 249,
        description:
          "Adorable hanging crochet baby turtle with a coral-peach shell, cream flippers, and a braided loop for bags, zippers, or backpacks.",
        imageUrl: "/images/products/turtle-charm.jpg",
        images: ["/images/products/turtle-charm.jpg"],
        available: true,
        madeToOrderDays: "2–3 days",
        featured: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "prod-5",
        title: "Crochet Daisy Flower Keychain",
        category: "Keychains & Charms",
        price: 149,
        description:
          "Lightweight scalloped white-and-yellow crochet daisy mounted on a sturdy silver keyring. Easy everyday pop of sunshine.",
        imageUrl: "/images/products/daisy-keychain.jpg",
        images: ["/images/products/daisy-keychain.jpg"],
        available: true,
        madeToOrderDays: "1–2 days",
        featured: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "prod-6",
        title: "Single Crochet Sunflower Stem",
        category: "Crochet Blooms",
        price: 199,
        description:
          "Single long-stem handmade sunflower with sculpted dark green leaves. Sweet solo desk bloom or keepsake gift.",
        imageUrl: "/images/products/single-sunflower.jpg",
        images: ["/images/products/single-sunflower.jpg"],
        available: true,
        madeToOrderDays: "2–3 days",
        featured: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "prod-7",
        title: "Black & Red Spider Ribbed Sweater",
        category: "Wearables",
        price: 1899,
        description:
          "Chunky ribbed handmade crochet sweater featuring a bold red spider emblem across the chest. Message on Instagram for custom sizing.",
        imageUrl: "/images/products/spider-sweater.jpg",
        images: ["/images/products/spider-sweater.jpg"],
        available: true,
        madeToOrderDays: "10–14 days",
        featured: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
    orders: [],
    complaints: [],
    customizations: [],
    emailLogs: [],
  };
}

export async function ensureStorage() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.mkdir(UPLOADS_DIR, { recursive: true });

  try {
    await fs.access(DB_PATH);
  } catch {
    const initial = buildInitialData();
    await writeDb(initial);
  }

  try {
    await fs.access(SECRET_PATH);
  } catch {
    const secret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
    await fs.writeFile(SECRET_PATH, secret, { mode: 0o600 });
  }
}

export async function getSessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const raw = await fs.readFile(SECRET_PATH, "utf8");
  return raw.trim();
}

export async function readDb() {
  const raw = await fs.readFile(DB_PATH, "utf8");
  const db = JSON.parse(raw);
  if (db.settings) {
    db.settings.upiId ??= "7569055135@axl";
    db.settings.upiPayeeName ??= db.settings.studioName || "Little Loop Studio";
    db.settings.customQrUrl ??= "";
    db.settings.ownerEmail ??= "thelittleloopstudio28@gmail.com";
    db.settings.smtpHost ??= process.env.SMTP_HOST || "smtp.gmail.com";
    db.settings.smtpPort ??= Number(process.env.SMTP_PORT || 465);
    db.settings.smtpUser ??= process.env.SMTP_USER || db.settings.ownerEmail;
    db.settings.smtpPass ??= process.env.SMTP_PASS || "";
    db.settings.shippingFee ??= 0;
    db.settings.freeShippingAbove ??= 0;
    db.settings.cancellationPolicy ??=
      "Orders can be cancelled before crafting or dispatch begins. Once shipped, cancellations are not available.";
    db.settings.refundPolicy ??=
      "Prepaid UPI orders cancelled before crafting, or items found unavailable or damaged, are refunded via UPI within 3–5 business days.";
  }
  db.counters ??= { product: 8, order: 1001, complaint: 101, customization: 201 };
  db.counters.customization ??= 201;
  db.customizations ??= [];
  db.emailLogs ??= [];
  if (Array.isArray(db.orders)) {
    for (const o of db.orders) {
      o.refundStatus ??= "None";
      o.cancellationReason ??= "";
    }
  }
  if (Array.isArray(db.products)) {
    for (const p of db.products) {
      if (!Array.isArray(p.images) || p.images.length === 0) {
        p.images = p.imageUrl ? [p.imageUrl] : [];
      }
      p.imageUrl = p.images[0] || p.imageUrl || "";
    }
  }
  return db;
}

export function writeDb(data) {
  return enqueueWrite(async () => {
    const tmpPath = `${DB_PATH}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), "utf8");
    await fs.rename(tmpPath, DB_PATH);
  });
}

export function updateDb(mutator) {
  return enqueueWrite(async () => {
    const raw = await fs.readFile(DB_PATH, "utf8");
    const db = JSON.parse(raw);
    const result = await mutator(db);
    const tmpPath = `${DB_PATH}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(db, null, 2), "utf8");
    await fs.rename(tmpPath, DB_PATH);
    return result;
  });
}
