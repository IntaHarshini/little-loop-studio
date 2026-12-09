import net from "node:net";
import tls from "node:tls";

function escapeHtml(str = "") {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatINR(amount) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(Number(amount) || 0);
}

function dotStuff(text) {
  return text.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
}

function sanitizeHeader(val = "") {
  return String(val).replace(/[\r\n]+/g, " ").trim();
}

export async function sendSmtpEmail({
  host = "smtp.gmail.com",
  port = 465,
  user,
  pass,
  from,
  to,
  subject,
  html,
  rejectUnauthorized = true,
}) {
  if (!user || !pass || !to) {
    throw new Error("Missing SMTP username, app password, or recipient email.");
  }

  return new Promise((resolve, reject) => {
    const tlsOpts = { host, port, rejectUnauthorized };
    if (!net.isIP(host)) {
      tlsOpts.servername = host;
    }
    const socket = tls.connect(tlsOpts, () => {});
    socket.setTimeout(12000);

    let buffer = "";
    let step = "GREETING";
    let settled = false;

    const finish = (err, info) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve(info);
    };

    const sendLine = (line) => {
      socket.write(`${line}\r\n`);
    };

    const processLines = () => {
      // SMTP multiline replies use '-' after 3-digit code; final line uses ' '
      const lines = buffer.split("\r\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        if (!line) continue;
        if (line.length >= 4 && line[3] === "-") continue;

        const code = Number(line.slice(0, 3));
        if (!Number.isFinite(code)) continue;

        if (step === "GREETING") {
          if (code !== 220) return finish(new Error(`SMTP greeting error: ${line}`));
          step = "EHLO";
          sendLine("EHLO littleloopstudio.local");
        } else if (step === "EHLO") {
          if (code !== 250) return finish(new Error(`SMTP EHLO error: ${line}`));
          step = "AUTH";
          sendLine("AUTH LOGIN");
        } else if (step === "AUTH") {
          if (code !== 334) return finish(new Error(`SMTP AUTH error: ${line}`));
          step = "USER";
          sendLine(Buffer.from(user, "utf8").toString("base64"));
        } else if (step === "USER") {
          if (code !== 334) return finish(new Error(`SMTP username rejected: ${line}`));
          step = "PASS";
          sendLine(Buffer.from(pass, "utf8").toString("base64"));
        } else if (step === "PASS") {
          if (code !== 235) return finish(new Error(`SMTP authentication failed: ${line}`));
          step = "MAIL_FROM";
          sendLine(`MAIL FROM:<${sanitizeHeader(from || user)}>`);
        } else if (step === "MAIL_FROM") {
          if (code !== 250) return finish(new Error(`SMTP MAIL FROM error: ${line}`));
          step = "RCPT_TO";
          sendLine(`RCPT TO:<${sanitizeHeader(to)}>`);
        } else if (step === "RCPT_TO") {
          if (code !== 250 && code !== 251) {
            return finish(new Error(`SMTP RCPT TO error: ${line}`));
          }
          step = "DATA";
          sendLine("DATA");
        } else if (step === "DATA") {
          if (code !== 354) return finish(new Error(`SMTP DATA error: ${line}`));
          step = "MESSAGE";
          const safeFrom = sanitizeHeader(from || user);
          const safeTo = sanitizeHeader(to);
          const safeSubject = sanitizeHeader(subject);
          const payload = [
            `From: "Little Loop Studio" <${safeFrom}>`,
            `To: <${safeTo}>`,
            `Subject: ${safeSubject}`,
            `Date: ${new Date().toUTCString()}`,
            `MIME-Version: 1.0`,
            `Content-Type: text/html; charset=utf-8`,
            ``,
            dotStuff(html),
            `.`,
          ].join("\r\n");
          socket.write(`${payload}\r\n`);
        } else if (step === "MESSAGE") {
          if (code !== 250) return finish(new Error(`SMTP send failed: ${line}`));
          step = "QUIT";
          sendLine("QUIT");
          finish(null, { accepted: true, response: line });
        }
      }
    };

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      processLines();
    });
    socket.on("timeout", () => finish(new Error("SMTP connection timed out.")));
    socket.on("error", (err) => finish(err));
    socket.on("end", () => {
      if (!settled && step !== "QUIT") {
        finish(new Error("SMTP connection closed unexpectedly."));
      }
    });
  });
}

function wrapEmailLayout(title, bodyHtml) {
  return `
    <div style="font-family:Arial,sans-serif;background:#fcfafd;padding:24px;color:#2b1e3d;">
      <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e8dcf5;border-radius:16px;padding:22px;">
        <div style="font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#8b63bc;">
          Little Loop Studio
        </div>
        <h2 style="margin:6px 0 14px;color:#2b1e3d;">${escapeHtml(title)}</h2>
        ${bodyHtml}
      </div>
    </div>
  `;
}

export function buildOrderEmail(order) {
  const rows = (order.items || [])
    .map(
      (i) =>
        `<li>${escapeHtml(i.title)} × ${i.quantity} — <strong>${escapeHtml(formatINR(i.subtotal))}</strong></li>`
    )
    .join("");
  const html = wrapEmailLayout(`New Crochet Order: ${order.id}`, `
    <p><strong>Customer:</strong> ${escapeHtml(order.customerName)}</p>
    <p><strong>Phone / WhatsApp:</strong> ${escapeHtml(order.phone)}</p>
    ${order.instagramHandle ? `<p><strong>Instagram:</strong> @${escapeHtml(order.instagramHandle)}</p>` : ""}
    ${order.email ? `<p><strong>Email:</strong> ${escapeHtml(order.email)}</p>` : ""}
    <p><strong>Delivery Address:</strong> ${escapeHtml(order.address)}${order.city ? `, ${escapeHtml(order.city)}` : ""}${order.pincode ? ` - ${escapeHtml(order.pincode)}` : ""}</p>
    <p><strong>Items Subtotal:</strong> ${escapeHtml(formatINR(order.itemsSubtotal ?? order.totalAmount))} • <strong>Shipping:</strong> ${order.shippingFee ? escapeHtml(formatINR(order.shippingFee)) : "Free"}</p>
    <p><strong>Order Total:</strong> ${escapeHtml(formatINR(order.totalAmount))}</p>
    <p><strong>UPI Payment Status:</strong> ${escapeHtml(order.paymentStatus || "Pending Verification")}${order.paymentApp ? ` via ${escapeHtml(order.paymentApp)}` : ""}${order.upiRef ? ` (UTR: ${escapeHtml(order.upiRef)})` : ""}</p>
    ${order.notes ? `<p><strong>Customer Note:</strong> ${escapeHtml(order.notes)}</p>` : ""}
    <p><strong>Items Ordered:</strong></p>
    <ul>${rows}</ul>
  `);
  return {
    subject: `[Little Loop Studio] New Order ${order.id} (${formatINR(order.totalAmount)})`,
    html,
  };
}

export function buildComplaintEmail(complaint) {
  const html = wrapEmailLayout(`Customer Complaint: ${complaint.id}`, `
    <p><strong>Customer:</strong> ${escapeHtml(complaint.customerName)}</p>
    <p><strong>Contact:</strong> ${escapeHtml(complaint.contact)}</p>
    ${complaint.orderId ? `<p><strong>Order ID:</strong> ${escapeHtml(complaint.orderId)}</p>` : ""}
    <p><strong>Issue Type:</strong> ${escapeHtml(complaint.issueType)}</p>
    <p><strong>Message:</strong></p>
    <div style="background:#f5effb;padding:12px;border-radius:10px;">${escapeHtml(complaint.message)}</div>
  `);
  return {
    subject: `[Little Loop Studio] Complaint ${complaint.id} — ${complaint.issueType}`,
    html,
  };
}

export function buildCustomizationEmail(customReq) {
  const html = wrapEmailLayout(`New Custom Order Inquiry: ${customReq.id}`, `
    <p><strong>Customer:</strong> ${escapeHtml(customReq.customerName)}</p>
    <p><strong>Contact (Phone / IG / Email):</strong> ${escapeHtml(customReq.contact)}</p>
    ${customReq.itemType ? `<p><strong>Item Type:</strong> ${escapeHtml(customReq.itemType)}</p>` : ""}
    ${customReq.colors ? `<p><strong>Preferred Colors / Size:</strong> ${escapeHtml(customReq.colors)}</p>` : ""}
    ${customReq.budget ? `<p><strong>Budget / Timeline:</strong> ${escapeHtml(customReq.budget)}</p>` : ""}
    <p><strong>Customization Details:</strong></p>
    <div style="background:#f5effb;padding:12px;border-radius:10px;">${escapeHtml(customReq.details)}</div>
  `);
  return {
    subject: `[Little Loop Studio] Custom Order Inquiry ${customReq.id} from ${customReq.customerName}`,
    html,
  };
}

export function buildOrderCancelledEmail(order) {
  const html = wrapEmailLayout(`Order Cancelled: ${order.id}`, `
    <p><strong>Customer:</strong> ${escapeHtml(order.customerName)}</p>
    <p><strong>Phone / WhatsApp:</strong> ${escapeHtml(order.phone)}</p>
    <p><strong>Order Total:</strong> ${escapeHtml(formatINR(order.totalAmount))}</p>
    <p><strong>UPI Payment Status:</strong> ${escapeHtml(order.paymentStatus || "Pending Verification")}${order.paymentApp ? ` via ${escapeHtml(order.paymentApp)}` : ""}${order.upiRef ? ` (UTR: ${escapeHtml(order.upiRef)})` : ""}</p>
    <p><strong>Refund Status:</strong> ${escapeHtml(order.refundStatus || "None")}</p>
    ${order.cancellationReason ? `<p><strong>Reason:</strong> ${escapeHtml(order.cancellationReason)}</p>` : ""}
  `);
  return {
    subject: `[Little Loop Studio] Order ${order.id} Cancelled (${order.refundStatus || "None"})`,
    html,
  };
}

export function buildTestEmail(ownerEmail) {
  return {
    subject: `[Little Loop Studio] Email Notifications Connected`,
    html: wrapEmailLayout("Test Notification Successful", `
      <p>Hello! Your Little Loop Studio website is now connected to send notifications to <strong>${escapeHtml(ownerEmail)}</strong>.</p>
      <p>You will receive emails here whenever a customer places an order, sends a custom order inquiry, or submits a complaint.</p>
    `),
  };
}
