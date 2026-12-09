import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import vm from "node:vm";
import {
  ROOT_DIR,
  UPLOADS_DIR,
  ensureStorage,
  getSessionSecret,
  hashPin,
  readDb,
  updateDb,
  verifyPin,
} from "./lib/store.js";
import {
  buildComplaintEmail,
  buildCustomizationEmail,
  buildOrderCancelledEmail,
  buildOrderEmail,
  buildTestEmail,
  sendSmtpEmail,
} from "./lib/mailer.js";

const PORT = Number(process.env.PORT || 3000);
const COOKIE_NAME = "lls_owner_session";
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGES_PER_PRODUCT = 10;

const ORDER_STATUSES = ["New", "Accepted", "Crocheting", "Shipped", "Delivered", "Cancelled"];
const PAYMENT_STATUSES = ["Pending Verification", "UTR Submitted", "Paid & Verified", "Refunded"];
const REFUND_STATUSES = ["None", "Refund Requested", "Refund Processing", "Refunded", "Not Applicable"];
const COMPLAINT_STATUSES = ["Open", "In Review", "Resolved"];
const CUSTOMIZATION_STATUSES = ["New", "In Discussion", "Quoted", "Confirmed", "Completed"];

const ALLOWED_IMAGE_MIME = new Map([
  ["image/jpeg", ".jpg"],
  ["image/jpg", ".jpg"],
  ["image/png", ".png"],
  ["image/webp", ".webp"],
  ["image/gif", ".gif"],
]);

const STATIC_MIME = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "application/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".png", "image/png"],
  [".webp", "image/webp"],
  [".gif", "image/gif"],
  [".svg", "image/svg+xml"],
  [".ico", "image/x-icon"],
]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function parseCookies(cookieHeader = "") {
  const out = {};
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function signToken(payload, secret) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

function verifyToken(token, secret) {
  if (!token || !token.includes(".")) return null;
  const [encoded, sig] = token.split(".");
  if (!encoded || !sig) return null;
  const expected = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function sanitizePublicSettings(settings) {
  const {
    ownerPinHash: _pin,
    smtpPass: _pass,
    smtpUser: _user,
    smtpHost: _host,
    smtpPort: _port,
    ownerEmail: _email,
    upiId: _upiId,
    ...publicSettings
  } = settings;
  return publicSettings;
}

function sanitizeOwnerSettings(settings) {
  const { ownerPinHash: _pin, smtpPass, ...ownerSettings } = settings;
  return {
    ...ownerSettings,
    hasSmtpPass: Boolean(smtpPass),
  };
}

async function recordEmailLog(entry) {
  await updateDb((db) => {
    db.emailLogs.unshift(entry);
    if (db.emailLogs.length > 50) {
      db.emailLogs.length = 50;
    }
  });
}

async function dispatchOwnerEmail(type, referenceId, emailContent) {
  const db = await readDb();
  const s = db.settings;
  const recipient = (s.ownerEmail || "").trim();
  const user = (s.smtpUser || recipient || "").trim();
  const pass = (s.smtpPass || "").trim();
  const host = (s.smtpHost || "smtp.gmail.com").trim();
  const port = Number(s.smtpPort || 465);
  const createdAt = new Date().toISOString();
  const logId = `EML-${Date.now().toString(36).toUpperCase()}`;

  if (!recipient) {
    const log = {
      id: logId,
      type,
      referenceId,
      recipient: "(not set)",
      subject: emailContent.subject,
      status: "Skipped",
      detail: "Owner notification email is empty.",
      createdAt,
    };
    await recordEmailLog(log);
    return log;
  }

  if (!pass) {
    const log = {
      id: logId,
      type,
      referenceId,
      recipient,
      subject: emailContent.subject,
      status: "Pending SMTP Setup",
      detail: "Saved in Owner Studio. Add your Gmail App Password in Settings & UPI to email Gmail.",
      createdAt,
    };
    await recordEmailLog(log);
    return log;
  }

  try {
    await sendSmtpEmail({
      host,
      port,
      user,
      pass,
      from: user,
      to: recipient,
      subject: emailContent.subject,
      html: emailContent.html,
      rejectUnauthorized: process.env.SMTP_ALLOW_SELF_SIGNED !== "true",
    });
    const log = {
      id: logId,
      type,
      referenceId,
      recipient,
      subject: emailContent.subject,
      status: "Sent",
      detail: `Delivered to ${recipient}`,
      createdAt,
    };
    await recordEmailLog(log);
    return log;
  } catch (err) {
    const log = {
      id: logId,
      type,
      referenceId,
      recipient,
      subject: emailContent.subject,
      status: "Failed",
      detail: err.message,
      createdAt,
    };
    await recordEmailLog(log);
    return log;
  }
}

function parsePrice(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num);
}

async function readRawBody(req, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new HttpError(413, "Request payload is too large.");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req) {
  const buf = await readRawBody(req, MAX_JSON_BYTES);
  if (buf.length === 0) return {};
  try {
    return JSON.parse(buf.toString("utf8"));
  } catch {
    throw new HttpError(400, "Invalid JSON payload.");
  }
}

async function readProductPayload(req) {
  const contentType = req.headers["content-type"] || "";
  if (contentType.includes("multipart/form-data")) {
    const buf = await readRawBody(req, MAX_UPLOAD_BYTES);
    const webReq = new Request("http://localhost/upload", {
      method: "POST",
      headers: { "content-type": contentType },
      body: buf,
    });
    const formData = await webReq.formData();
    const fields = {};
    const savedImageUrls = [];

    for (const [key, value] of formData.entries()) {
      if (typeof value === "string") {
        fields[key] = value;
      } else if (
        (key === "images" || key === "image") &&
        value &&
        typeof value.arrayBuffer === "function" &&
        value.size > 0
      ) {
        if (savedImageUrls.length >= MAX_IMAGES_PER_PRODUCT) {
          throw new HttpError(400, `You can upload up to ${MAX_IMAGES_PER_PRODUCT} photos at once.`);
        }
        if (value.size > MAX_IMAGE_BYTES) {
          throw new HttpError(400, "Each image must be 8 MB or smaller.");
        }
        const ext = ALLOWED_IMAGE_MIME.get(value.type);
        if (!ext) {
          throw new HttpError(400, "Please upload JPG, PNG, WebP, or GIF images.");
        }
        const filename = `craft-${Date.now()}-${crypto.randomBytes(5).toString("hex")}${ext}`;
        const bytes = Buffer.from(await value.arrayBuffer());
        await fs.writeFile(path.join(UPLOADS_DIR, filename), bytes);
        savedImageUrls.push(`/uploads/${filename}`);
      }
    }

    return { fields, savedImageUrls };
  }

  const fields = await readJsonBody(req);
  return { fields, savedImageUrls: [] };
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

async function serveFile(res, baseDir, relPath) {
  const normalized = path.posix.normalize(relPath).replace(/^\/+/, "");
  const fullPath = path.resolve(baseDir, normalized);
  if (!fullPath.startsWith(baseDir + path.sep) && fullPath !== baseDir) {
    return false;
  }
  try {
    const stat = await fs.stat(fullPath);
    if (!stat.isFile()) return false;
    const ext = path.extname(fullPath).toLowerCase();
    const mime = STATIC_MIME.get(ext) || "application/octet-stream";
    const data = await fs.readFile(fullPath);
    res.writeHead(200, {
      "Content-Type": mime,
      "Content-Length": data.length,
    });
    res.end(data);
    return true;
  } catch {
    return false;
  }
}

await ensureStorage();
const SESSION_SECRET = await getSessionSecret();

let qrFactory = null;
try {
  const qrSource = await fs.readFile(path.join(PUBLIC_DIR, "vendor", "qrcode.min.js"), "utf8");
  const qrSandbox = { window: {}, self: {}, globalThis: {} };
  vm.runInNewContext(qrSource, qrSandbox);
  qrFactory = qrSandbox.qrcode || qrSandbox.window.qrcode || null;
} catch {
  qrFactory = null;
}

function isOwnerAuthenticated(req) {
  const cookies = parseCookies(req.headers.cookie);
  const auth = req.headers.authorization || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : null;
  const token = bearer || cookies[COOKIE_NAME];
  return Boolean(verifyToken(token, SESSION_SECRET));
}

function requireOwner(req) {
  if (!isOwnerAuthenticated(req)) {
    throw new HttpError(401, "Owner authentication required.");
  }
}

async function handleApi(req, res, pathname, url) {
  const method = req.method || "GET";

  if (method === "GET" && pathname === "/api/health") {
    return sendJson(res, 200, { ok: true });
  }

  const buildUpiQuery = (upiId, payee, amount, includeAmount = false) => {
    const cleanPa = String(upiId).trim();
    const cleanPn = encodeURIComponent(String(payee || "Little Loop Studio").trim());
    const parts = [`pa=${cleanPa}`, `pn=${cleanPn}`];
    if (includeAmount && amount > 0) {
      parts.push(`am=${amount.toFixed(2)}`);
    }
    parts.push("cu=INR");
    return parts.join("&");
  };

  if (method === "GET" && pathname === "/api/upi-qr") {
    const db = await readDb();
    if (db.settings.customQrUrl && db.settings.customQrUrl.startsWith("/uploads/")) {
      const ok = await serveFile(res, UPLOADS_DIR, path.basename(db.settings.customQrUrl));
      if (ok) return;
    }
    if (!qrFactory) {
      throw new HttpError(500, "QR generator unavailable.");
    }
    const upiId = (db.settings.upiId || "").trim();
    if (!upiId) {
      throw new HttpError(400, "UPI ID is not configured.");
    }
    const payee = (db.settings.upiPayeeName || db.settings.studioName || "Little Loop Studio").trim();
    const rawAmount = Number(url.searchParams.get("amount") || 0);
    const amount = Number.isFinite(rawAmount) && rawAmount > 0 ? Math.round(rawAmount) : 0;
    const includeAmount = url.searchParams.get("dynamic") === "1";
    const query = buildUpiQuery(upiId, payee, amount, includeAmount);
    const qr = qrFactory(0, "M");
    qr.addData(`upi://pay?${query}`);
    qr.make();
    const svg = qr.createSvgTag({ scalable: true, margin: 4 });
    res.writeHead(200, {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Content-Length": Buffer.byteLength(svg),
      "Cache-Control": "no-store",
    });
    res.end(svg);
    return;
  }

  if (method === "GET" && pathname === "/api/upi-redirect") {
    const db = await readDb();
    const upiId = (db.settings.upiId || "").trim();
    if (!upiId) {
      throw new HttpError(400, "UPI ID is not configured.");
    }
    const payee = (db.settings.upiPayeeName || db.settings.studioName || "Little Loop Studio").trim();
    const rawAmount = Number(url.searchParams.get("amount") || 0);
    const amount = Number.isFinite(rawAmount) && rawAmount > 0 ? Math.round(rawAmount) : 0;
    const app = String(url.searchParams.get("app") || "other").toLowerCase();
    const query = buildUpiQuery(upiId, payee, amount, true);

    const schemeMap = {
      phonepe: `phonepe://pay?${query}`,
      gpay: `tez://upi/pay?${query}`,
      paytm: `paytmmp://pay?${query}`,
      supermoney: `upi://pay?${query}`,
      other: `upi://pay?${query}`,
    };
    const targetUri = schemeMap[app] || schemeMap.other;
    res.writeHead(302, {
      Location: targetUri,
      "Cache-Control": "no-store",
    });
    res.end();
    return;
  }

  if (method === "GET" && pathname === "/api/storefront") {
    const db = await readDb();
    return sendJson(res, 200, {
      settings: sanitizePublicSettings(db.settings),
      products: db.products,
    });
  }

  if (method === "POST" && pathname === "/api/orders") {
    const {
      customerName = "",
      phone = "",
      email = "",
      instagramHandle = "",
      address = "",
      city = "",
      pincode = "",
      notes = "",
      upiRef = "",
      paymentApp = "",
      items = [],
    } = await readJsonBody(req);

    if (!String(customerName).trim() || !String(phone).trim() || !String(address).trim()) {
      throw new HttpError(400, "Name, phone/WhatsApp number, and delivery address are required.");
    }
    if (!Array.isArray(items) || items.length === 0) {
      throw new HttpError(400, "Please select at least one crochet item to order.");
    }

    const order = await updateDb((db) => {
      const productMap = new Map(db.products.map((p) => [p.id, p]));
      const lineItems = [];
      let itemsSubtotal = 0;

      for (const entry of items) {
        const product = productMap.get(entry.productId);
        const qty = Math.max(1, Math.min(25, Math.floor(Number(entry.quantity) || 1)));
        if (!product) {
          throw new HttpError(400, "One of the selected items is no longer available.");
        }
        if (!product.available) {
          throw new HttpError(400, `"${product.title}" is currently marked sold out.`);
        }
        const subtotal = product.price * qty;
        itemsSubtotal += subtotal;
        lineItems.push({
          productId: product.id,
          title: product.title,
          price: product.price,
          quantity: qty,
          subtotal,
          imageUrl: product.imageUrl,
        });
      }

      const configuredFee = Math.max(0, Math.round(Number(db.settings.shippingFee) || 0));
      const freeThreshold = Math.max(0, Math.round(Number(db.settings.freeShippingAbove) || 0));
      const shippingFee = freeThreshold > 0 && itemsSubtotal >= freeThreshold ? 0 : configuredFee;
      const totalAmount = itemsSubtotal + shippingFee;

      const idNum = db.counters.order++;
      const now = new Date().toISOString();
      const cleanedUpiRef = String(upiRef).trim();
      const created = {
        id: `LLS-${idNum}`,
        customerName: String(customerName).trim(),
        phone: String(phone).trim(),
        email: String(email).trim(),
        instagramHandle: String(instagramHandle).trim().replace(/^@/, ""),
        address: String(address).trim(),
        city: String(city).trim(),
        pincode: String(pincode).trim(),
        notes: String(notes).trim(),
        upiRef: cleanedUpiRef,
        paymentApp: String(paymentApp).trim(),
        paymentStatus: cleanedUpiRef ? "UTR Submitted" : "Pending Verification",
        refundStatus: "None",
        cancellationReason: "",
        shippingCourier: "",
        trackingInfo: "",
        items: lineItems,
        itemsSubtotal,
        shippingFee,
        totalAmount,
        status: "New",
        createdAt: now,
        updatedAt: now,
      };
      db.orders.unshift(created);
      return created;
    });

    void dispatchOwnerEmail("Order", order.id, buildOrderEmail(order));
    return sendJson(res, 201, { order });
  }

  if (method === "POST" && pathname === "/api/orders/lookup") {
    const { orderId = "", phone = "" } = await readJsonBody(req);
    const normId = String(orderId).trim().toUpperCase();
    const normPhone = String(phone).replace(/\D/g, "").slice(-10);
    if (!normId || normPhone.length < 6) {
      throw new HttpError(400, "Enter both your Order ID (e.g. LLS-1001) and phone number.");
    }

    const db = await readDb();
    const order = db.orders.find(
      (o) => o.id.toUpperCase() === normId && String(o.phone).replace(/\D/g, "").slice(-10) === normPhone
    );
    if (!order) {
      throw new HttpError(404, "No order found matching that Order ID and phone number.");
    }

    return sendJson(res, 200, {
      order: {
        id: order.id,
        status: order.status,
        paymentStatus: order.paymentStatus,
        refundStatus: order.refundStatus || "None",
        cancellationReason: order.cancellationReason || "",
        itemsSubtotal: order.itemsSubtotal ?? order.totalAmount,
        shippingFee: order.shippingFee ?? 0,
        totalAmount: order.totalAmount,
        shippingCourier: order.shippingCourier || "",
        trackingInfo: order.trackingInfo || "",
        createdAt: order.createdAt,
        items: (order.items || []).map((i) => ({
          title: i.title,
          quantity: i.quantity,
          subtotal: i.subtotal,
        })),
      },
    });
  }

  if (method === "POST" && pathname === "/api/orders/cancel") {
    const { orderId = "", phone = "", reason = "", upiRefundRequested = false } = await readJsonBody(req);
    const normId = String(orderId).trim().toUpperCase();
    const normPhone = String(phone).replace(/\D/g, "").slice(-10);
    if (!normId || normPhone.length < 6) {
      throw new HttpError(400, "Enter both your Order ID and phone number to cancel.");
    }

    const cancelled = await updateDb((db) => {
      const order = db.orders.find(
        (o) => o.id.toUpperCase() === normId && String(o.phone).replace(/\D/g, "").slice(-10) === normPhone
      );
      if (!order) {
        throw new HttpError(404, "No order found matching that Order ID and phone number.");
      }
      if (order.status === "Cancelled") {
        throw new HttpError(400, `Order ${order.id} is already cancelled.`);
      }
      if (["Shipped", "Delivered"].includes(order.status)) {
        throw new HttpError(
          400,
          `Order ${order.id} is already ${order.status.toLowerCase()} and cannot be cancelled online. Please submit a support request below.`
        );
      }

      order.status = "Cancelled";
      order.cancellationReason = String(reason).trim() || "Cancelled by customer";
      const hasPaid =
        Boolean(order.upiRef) ||
        order.paymentStatus === "Paid & Verified" ||
        order.paymentStatus === "UTR Submitted" ||
        Boolean(upiRefundRequested);
      order.refundStatus = hasPaid ? "Refund Requested" : "None";
      order.updatedAt = new Date().toISOString();
      return order;
    });

    void dispatchOwnerEmail("Cancellation", cancelled.id, buildOrderCancelledEmail(cancelled));
    return sendJson(res, 200, {
      order: {
        id: cancelled.id,
        status: cancelled.status,
        paymentStatus: cancelled.paymentStatus,
        refundStatus: cancelled.refundStatus,
        cancellationReason: cancelled.cancellationReason,
      },
    });
  }

  if (method === "POST" && pathname === "/api/complaints") {
    const {
      customerName = "",
      contact = "",
      orderId = "",
      issueType = "Other",
      message = "",
    } = await readJsonBody(req);

    if (!String(customerName).trim() || !String(contact).trim() || !String(message).trim()) {
      throw new HttpError(400, "Name, contact info, and complaint details are required.");
    }

    const complaint = await updateDb((db) => {
      const idNum = db.counters.complaint++;
      const now = new Date().toISOString();
      const created = {
        id: `CMP-${idNum}`,
        orderId: String(orderId).trim().toUpperCase(),
        customerName: String(customerName).trim(),
        contact: String(contact).trim(),
        issueType: String(issueType).trim() || "Other",
        message: String(message).trim(),
        status: "Open",
        ownerNotes: "",
        createdAt: now,
        updatedAt: now,
      };
      db.complaints.unshift(created);
      return created;
    });

    void dispatchOwnerEmail("Complaint", complaint.id, buildComplaintEmail(complaint));
    return sendJson(res, 201, { complaint });
  }

  if (method === "POST" && pathname === "/api/customizations") {
    const {
      customerName = "",
      contact = "",
      itemType = "",
      colors = "",
      budget = "",
      details = "",
    } = await readJsonBody(req);

    if (!String(customerName).trim() || !String(contact).trim() || !String(details).trim()) {
      throw new HttpError(400, "Name, contact info, and customization details are required.");
    }

    const customization = await updateDb((db) => {
      const idNum = db.counters.customization++;
      const now = new Date().toISOString();
      const created = {
        id: `CUST-${idNum}`,
        customerName: String(customerName).trim(),
        contact: String(contact).trim(),
        itemType: String(itemType).trim(),
        colors: String(colors).trim(),
        budget: String(budget).trim(),
        details: String(details).trim(),
        status: "New",
        ownerNotes: "",
        createdAt: now,
        updatedAt: now,
      };
      db.customizations.unshift(created);
      return created;
    });

    void dispatchOwnerEmail(
      "Customization",
      customization.id,
      buildCustomizationEmail(customization)
    );
    return sendJson(res, 201, { customization });
  }

  if (method === "GET" && pathname === "/api/owner/session") {
    return sendJson(res, 200, { authenticated: isOwnerAuthenticated(req) });
  }

  if (method === "POST" && pathname === "/api/owner/login") {
    const { pin = "" } = await readJsonBody(req);
    const db = await readDb();
    if (!verifyPin(pin, db.settings.ownerPinHash)) {
      throw new HttpError(401, "Incorrect owner passcode.");
    }
    const token = signToken(
      { role: "owner", exp: Date.now() + 7 * 24 * 60 * 60 * 1000 },
      SESSION_SECRET
    );
    const maxAge = 7 * 24 * 60 * 60;
    return sendJson(
      res,
      200,
      { authenticated: true },
      {
        "Set-Cookie": `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`,
      }
    );
  }

  if (method === "POST" && pathname === "/api/owner/logout") {
    return sendJson(
      res,
      200,
      { authenticated: false },
      {
        "Set-Cookie": `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`,
      }
    );
  }

  if (method === "GET" && pathname === "/api/owner/dashboard") {
    requireOwner(req);
    const db = await readDb();
    return sendJson(res, 200, {
      settings: sanitizeOwnerSettings(db.settings),
      products: db.products,
      orders: db.orders,
      complaints: db.complaints,
      customizations: db.customizations,
      emailLogs: db.emailLogs,
    });
  }

  if (method === "POST" && pathname === "/api/owner/products") {
    requireOwner(req);
    const { fields, savedImageUrls } = await readProductPayload(req);
    const {
      title = "",
      category = "Handmade Crochet",
      price,
      description = "",
      madeToOrderDays = "3–5 days",
      available = "true",
      featured = "false",
      imageUrl = "",
    } = fields;

    const parsedPrice = parsePrice(price);
    if (!String(title).trim()) {
      throw new HttpError(400, "Item title is required.");
    }
    if (parsedPrice === null) {
      throw new HttpError(400, "Please enter a valid price in INR.");
    }

    const images = savedImageUrls.length > 0
      ? savedImageUrls
      : String(imageUrl).trim()
        ? [String(imageUrl).trim()]
        : [];
    if (images.length === 0) {
      throw new HttpError(400, "Please upload at least one photo of your crochet piece.");
    }

    const product = await updateDb((db) => {
      const idNum = db.counters.product++;
      const now = new Date().toISOString();
      const created = {
        id: `prod-${idNum}`,
        title: String(title).trim(),
        category: String(category).trim() || "Handmade Crochet",
        price: parsedPrice,
        description: String(description).trim(),
        imageUrl: images[0],
        images,
        available: String(available) !== "false",
        madeToOrderDays: String(madeToOrderDays).trim() || "3–5 days",
        featured: String(featured) === "true",
        createdAt: now,
        updatedAt: now,
      };
      db.products.unshift(created);
      return created;
    });

    return sendJson(res, 201, { product });
  }

  if (pathname.startsWith("/api/owner/products/")) {
    requireOwner(req);
    const id = decodeURIComponent(pathname.slice("/api/owner/products/".length));

    if (method === "PATCH") {
      const { fields, savedImageUrls } = await readProductPayload(req);
      let uploadsToRemove = [];

      const updated = await updateDb((db) => {
        const item = db.products.find((p) => p.id === id);
        if (!item) return null;

        const prevImages = Array.isArray(item.images) && item.images.length
          ? item.images
          : item.imageUrl
            ? [item.imageUrl]
            : [];

        if (fields.title !== undefined) {
          if (!String(fields.title).trim()) {
            throw new HttpError(400, "Item title cannot be empty.");
          }
          item.title = String(fields.title).trim();
        }
        if (fields.category !== undefined) {
          item.category = String(fields.category).trim() || "Handmade Crochet";
        }
        if (fields.price !== undefined) {
          const parsed = parsePrice(fields.price);
          if (parsed === null) {
            throw new HttpError(400, "Price must be a valid non-negative INR number.");
          }
          item.price = parsed;
        }
        if (fields.description !== undefined) {
          item.description = String(fields.description).trim();
        }
        if (fields.madeToOrderDays !== undefined) {
          item.madeToOrderDays = String(fields.madeToOrderDays).trim() || "3–5 days";
        }
        if (fields.available !== undefined) {
          item.available = fields.available === true || String(fields.available) === "true";
        }
        if (fields.featured !== undefined) {
          item.featured = fields.featured === true || String(fields.featured) === "true";
        }

        if (fields.existingImages !== undefined || savedImageUrls.length > 0) {
          let keptImages = prevImages;
          if (fields.existingImages !== undefined) {
            try {
              const parsed = JSON.parse(fields.existingImages);
              if (Array.isArray(parsed)) {
                keptImages = parsed.filter((u) => prevImages.includes(u));
              }
            } catch {
              throw new HttpError(400, "Invalid existingImages list.");
            }
          }
          const nextImages = [...keptImages, ...savedImageUrls].slice(0, MAX_IMAGES_PER_PRODUCT);
          if (nextImages.length === 0) {
            throw new HttpError(400, "Keep or upload at least one photo for this creation.");
          }
          uploadsToRemove = prevImages
            .filter((u) => u.startsWith("/uploads/") && !nextImages.includes(u))
            .map((u) => path.basename(u));
          item.images = nextImages;
          item.imageUrl = nextImages[0];
        }

        item.updatedAt = new Date().toISOString();
        return item;
      });

      if (!updated) {
        throw new HttpError(404, "Product not found.");
      }
      for (const fname of uploadsToRemove) {
        await fs.unlink(path.join(UPLOADS_DIR, fname)).catch(() => {});
      }
      return sendJson(res, 200, { product: updated });
    }

    if (method === "DELETE") {
      const removed = await updateDb((db) => {
        const idx = db.products.findIndex((p) => p.id === id);
        if (idx === -1) return null;
        const [item] = db.products.splice(idx, 1);
        return item;
      });

      if (!removed) {
        throw new HttpError(404, "Product not found.");
      }
      const allImgs = new Set([
        ...(Array.isArray(removed.images) ? removed.images : []),
        removed.imageUrl,
      ].filter(Boolean));
      for (const imgPath of allImgs) {
        if (imgPath.startsWith("/uploads/")) {
          await fs.unlink(path.join(UPLOADS_DIR, path.basename(imgPath))).catch(() => {});
        }
      }
      return sendJson(res, 200, { deleted: id });
    }
  }

  if (method === "PATCH" && pathname.startsWith("/api/owner/orders/")) {
    requireOwner(req);
    const id = decodeURIComponent(pathname.slice("/api/owner/orders/".length));
    const {
      status,
      paymentStatus,
      refundStatus,
      cancellationReason,
      shippingFee,
      shippingCourier,
      trackingInfo,
    } = await readJsonBody(req);
    if (status !== undefined && !ORDER_STATUSES.includes(status)) {
      throw new HttpError(400, "Invalid order status.");
    }
    if (paymentStatus !== undefined && !PAYMENT_STATUSES.includes(paymentStatus)) {
      throw new HttpError(400, "Invalid payment status.");
    }
    if (refundStatus !== undefined && !REFUND_STATUSES.includes(refundStatus)) {
      throw new HttpError(400, "Invalid refund status.");
    }
    if (shippingFee !== undefined && parsePrice(shippingFee) === null) {
      throw new HttpError(400, "Shipping charge must be a non-negative INR number.");
    }

    const updated = await updateDb((db) => {
      const order = db.orders.find((o) => o.id === id);
      if (!order) return null;
      if (status !== undefined) order.status = status;
      if (paymentStatus !== undefined) order.paymentStatus = paymentStatus;
      if (refundStatus !== undefined) order.refundStatus = refundStatus;
      if (cancellationReason !== undefined) order.cancellationReason = String(cancellationReason).trim();
      if (shippingFee !== undefined) {
        const parsedFee = parsePrice(shippingFee);
        const subtotal = order.itemsSubtotal ?? order.items.reduce((s, i) => s + (i.subtotal || 0), 0);
        order.itemsSubtotal = subtotal;
        order.shippingFee = parsedFee;
        order.totalAmount = subtotal + parsedFee;
      }
      if (shippingCourier !== undefined) order.shippingCourier = String(shippingCourier).trim();
      if (trackingInfo !== undefined) order.trackingInfo = String(trackingInfo).trim();
      order.updatedAt = new Date().toISOString();
      return order;
    });

    if (!updated) throw new HttpError(404, "Order not found.");
    return sendJson(res, 200, { order: updated });
  }

  if (method === "PATCH" && pathname.startsWith("/api/owner/complaints/")) {
    requireOwner(req);
    const id = decodeURIComponent(pathname.slice("/api/owner/complaints/".length));
    const { status, ownerNotes } = await readJsonBody(req);
    if (status !== undefined && !COMPLAINT_STATUSES.includes(status)) {
      throw new HttpError(400, "Invalid complaint status.");
    }

    const updated = await updateDb((db) => {
      const complaint = db.complaints.find((c) => c.id === id);
      if (!complaint) return null;
      if (status !== undefined) complaint.status = status;
      if (ownerNotes !== undefined) complaint.ownerNotes = String(ownerNotes).trim();
      complaint.updatedAt = new Date().toISOString();
      return complaint;
    });

    if (!updated) throw new HttpError(404, "Complaint not found.");
    return sendJson(res, 200, { complaint: updated });
  }

  if (method === "PATCH" && pathname.startsWith("/api/owner/customizations/")) {
    requireOwner(req);
    const id = decodeURIComponent(pathname.slice("/api/owner/customizations/".length));
    const { status, ownerNotes } = await readJsonBody(req);
    if (status !== undefined && !CUSTOMIZATION_STATUSES.includes(status)) {
      throw new HttpError(400, "Invalid customization status.");
    }

    const updated = await updateDb((db) => {
      const customReq = db.customizations.find((c) => c.id === id);
      if (!customReq) return null;
      if (status !== undefined) customReq.status = status;
      if (ownerNotes !== undefined) customReq.ownerNotes = String(ownerNotes).trim();
      customReq.updatedAt = new Date().toISOString();
      return customReq;
    });

    if (!updated) throw new HttpError(404, "Customization request not found.");
    return sendJson(res, 200, { customization: updated });
  }

  if (method === "POST" && pathname === "/api/owner/test-email") {
    requireOwner(req);
    const db = await readDb();
    const recipient = (db.settings.ownerEmail || "").trim();
    const log = await dispatchOwnerEmail("Test", "TEST", buildTestEmail(recipient));
    if (log.status === "Sent") {
      return sendJson(res, 200, { ok: true, log });
    }
    throw new HttpError(400, log.detail || "Could not send test email.");
  }

  if (method === "POST" && pathname === "/api/owner/qr-image") {
    requireOwner(req);
    const { savedImageUrls } = await readProductPayload(req);
    if (!savedImageUrls.length) {
      throw new HttpError(400, "Please upload a QR scanner image (JPG, PNG, or WebP).");
    }
    const newQrUrl = savedImageUrls[0];
    let oldQrFile = null;
    const settings = await updateDb((db) => {
      if (db.settings.customQrUrl && db.settings.customQrUrl.startsWith("/uploads/")) {
        oldQrFile = path.basename(db.settings.customQrUrl);
      }
      db.settings.customQrUrl = newQrUrl;
      return sanitizeOwnerSettings(db.settings);
    });
    if (oldQrFile && oldQrFile !== path.basename(newQrUrl)) {
      await fs.unlink(path.join(UPLOADS_DIR, oldQrFile)).catch(() => {});
    }
    return sendJson(res, 200, { settings });
  }

  if (method === "DELETE" && pathname === "/api/owner/qr-image") {
    requireOwner(req);
    let oldQrFile = null;
    const settings = await updateDb((db) => {
      if (db.settings.customQrUrl && db.settings.customQrUrl.startsWith("/uploads/")) {
        oldQrFile = path.basename(db.settings.customQrUrl);
      }
      db.settings.customQrUrl = "";
      return sanitizeOwnerSettings(db.settings);
    });
    if (oldQrFile) {
      await fs.unlink(path.join(UPLOADS_DIR, oldQrFile)).catch(() => {});
    }
    return sendJson(res, 200, { settings });
  }

  if (method === "PATCH" && pathname === "/api/owner/settings") {
    requireOwner(req);
    const {
      studioName,
      tagline,
      bio,
      instagramHandle,
      ownerEmail,
      smtpHost,
      smtpPort,
      smtpUser,
      smtpPass,
      upiId,
      upiPayeeName,
      shippingFee,
      freeShippingAbove,
      shippingNote,
      cancellationPolicy,
      refundPolicy,
      newPin,
    } = await readJsonBody(req);
    if (newPin !== undefined && newPin !== "" && String(newPin).trim().length < 4) {
      throw new HttpError(400, "Owner passcode must be at least 4 characters.");
    }
    if (shippingFee !== undefined && shippingFee !== "" && parsePrice(shippingFee) === null) {
      throw new HttpError(400, "Shipping charge must be a non-negative INR amount.");
    }
    if (freeShippingAbove !== undefined && freeShippingAbove !== "" && parsePrice(freeShippingAbove) === null) {
      throw new HttpError(400, "Free shipping threshold must be a non-negative INR amount.");
    }

    const settings = await updateDb((db) => {
      if (studioName?.trim()) db.settings.studioName = studioName.trim();
      if (tagline?.trim()) db.settings.tagline = tagline.trim();
      if (bio?.trim()) db.settings.bio = bio.trim();
      if (instagramHandle?.trim()) {
        db.settings.instagramHandle = instagramHandle.trim().replace(/^@/, "");
      }
      if (ownerEmail !== undefined && String(ownerEmail).trim()) {
        db.settings.ownerEmail = String(ownerEmail).trim();
      }
      if (smtpHost !== undefined && String(smtpHost).trim()) {
        db.settings.smtpHost = String(smtpHost).trim();
      }
      if (smtpPort !== undefined && Number.isFinite(Number(smtpPort)) && Number(smtpPort) > 0) {
        db.settings.smtpPort = Number(smtpPort);
      }
      if (smtpUser !== undefined && String(smtpUser).trim()) {
        db.settings.smtpUser = String(smtpUser).trim();
      }
      if (smtpPass !== undefined && String(smtpPass).trim()) {
        db.settings.smtpPass = String(smtpPass).trim();
      }
      if (upiId !== undefined && String(upiId).trim()) {
        db.settings.upiId = String(upiId).trim();
      }
      if (upiPayeeName !== undefined && String(upiPayeeName).trim()) {
        db.settings.upiPayeeName = String(upiPayeeName).trim();
      }
      if (shippingFee !== undefined && shippingFee !== "") {
        db.settings.shippingFee = parsePrice(shippingFee);
      }
      if (freeShippingAbove !== undefined && freeShippingAbove !== "") {
        db.settings.freeShippingAbove = parsePrice(freeShippingAbove);
      }
      if (shippingNote?.trim()) db.settings.shippingNote = shippingNote.trim();
      if (cancellationPolicy !== undefined && String(cancellationPolicy).trim()) {
        db.settings.cancellationPolicy = String(cancellationPolicy).trim();
      }
      if (refundPolicy !== undefined && String(refundPolicy).trim()) {
        db.settings.refundPolicy = String(refundPolicy).trim();
      }
      if (newPin && String(newPin).trim().length >= 4) {
        db.settings.ownerPinHash = hashPin(String(newPin).trim());
      }
      return sanitizeOwnerSettings(db.settings);
    });

    return sendJson(res, 200, { settings });
  }

  throw new HttpError(404, "API route not found.");
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = decodeURIComponent(url.pathname);

    if (pathname.startsWith("/api/")) {
      await handleApi(req, res, pathname, url);
      return;
    }

    if (pathname.startsWith("/uploads/")) {
      const rel = pathname.slice("/uploads/".length);
      if (await serveFile(res, UPLOADS_DIR, rel)) return;
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    const target =
      pathname === "/"
        ? "index.html"
        : pathname === "/phone-preview"
          ? "phone-preview.html"
          : pathname.slice(1);
    if (await serveFile(res, PUBLIC_DIR, target)) return;

    // SPA fallback (e.g., /owner)
    if (await serveFile(res, PUBLIC_DIR, "index.html")) return;

    res.writeHead(404);
    res.end("Not found");
  } catch (err) {
    if (err instanceof HttpError) {
      sendJson(res, err.status, { error: err.message });
      return;
    }
    console.error(err);
    sendJson(res, 500, { error: "Something went wrong on the server." });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Little Loop Studio running at http://localhost:${PORT}`);
});
