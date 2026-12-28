// Local WhatsApp Web bridge: one linked WhatsApp account per workspace.
//
// Unofficial (WhatsApp Web protocol via Baileys). Meant for testing: WhatsApp
// can ban numbers that send bulk or unsolicited messages this way.
//
// Listens on 127.0.0.1 only and requires the X-Bridge-Token header.

import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import makeWASocket, { DisconnectReason, fetchLatestBaileysVersion, useMultiFileAuthState } from "@whiskeysockets/baileys";
import pino from "pino";
import QRCode from "qrcode";

const HERE = dirname(fileURLToPath(import.meta.url));
const SESSIONS_DIR = join(HERE, "sessions");
const PORT = Number(process.env.WHATSAPP_BRIDGE_PORT || 8790);
const TOKEN = process.env.WHATSAPP_BRIDGE_TOKEN || "";
const MIN_SEND_GAP_MS = 4000; // spacing between messages lowers ban risk
// Where incoming messages are posted (the backend's inbound endpoint).
const INBOUND_URL = process.env.WHATSAPP_BRIDGE_INBOUND_URL || "";

if (!TOKEN) {
  console.error("WHATSAPP_BRIDGE_TOKEN is not set; refusing to start.");
  process.exit(1);
}
mkdirSync(SESSIONS_DIR, { recursive: true });

const logger = pino({ level: "silent" });
/** @type {Map<string, {sock: any, status: string, qr: string|null, phone: string|null, error: string|null, lastSend: number, queue: Promise<any>}>} */
const sessions = new Map();

const sessionDir = (org) => join(SESSIONS_DIR, org);

function publicState(org) {
  const s = sessions.get(org);
  if (!s) return { status: existsSync(join(sessionDir(org), "creds.json")) ? "connecting" : "idle", qr: null, phone: null, error: null };
  return { status: s.status, qr: s.qr, phone: s.phone, error: s.error };
}

async function start(org) {
  const existing = sessions.get(org);
  if (existing && existing.status !== "logged_out" && existing.status !== "error") return;
  const state = existing ?? { sock: null, status: "connecting", qr: null, phone: null, error: null, lastSend: 0, queue: Promise.resolve() };
  state.status = "connecting";
  state.error = null;
  sessions.set(org, state);

  const { state: auth, saveCreds } = await useMultiFileAuthState(sessionDir(org));
  let version;
  try {
    ({ version } = await fetchLatestBaileysVersion());
  } catch {
    version = undefined;
  }
  const sock = makeWASocket({ auth, logger, version, browser: ["Fcoused", "Chrome", "1.0"], markOnlineOnConnect: false, syncFullHistory: false });
  state.sock = sock;
  sock.ev.on("creds.update", saveCreds);
  sock.ev.on("messages.upsert", ({ messages, type }) => {
    for (const m of messages) {
      // Metadata only, never message text.
      console.log(`upsert type=${type} fromMe=${!!m.key?.fromMe} jid=${(m.key?.remoteJid || "").replace(/^\d+(?=\d{4}@)/, "***")} kind=${Object.keys(m.message || {}).join(",") || "none"} stub=${m.messageStubType ?? "-"}`);
    }
    if (type !== "notify") return;
    for (const msg of messages) forwardInbound(org, sock, msg).catch((err) => console.error("inbound forward failed", err?.message || err));
  });
  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      state.status = "qr";
      state.qr = await QRCode.toDataURL(qr, { margin: 1, width: 320 });
    }
    if (connection === "open") {
      state.status = "connected";
      state.qr = null;
      state.phone = (sock.user?.id || "").split(":")[0].split("@")[0] || null;
    }
    if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        state.status = "logged_out";
        state.qr = null;
        state.phone = null;
        rmSync(sessionDir(org), { recursive: true, force: true });
      } else {
        state.status = "connecting";
        setTimeout(() => {
          state.status = "error"; // let start() run again
          start(org).catch((err) => { state.status = "error"; state.error = String(err?.message || err); });
        }, 2000);
      }
    }
  });
}

function messageText(message) {
  if (!message) return "";
  return (
    message.conversation ||
    message.extendedTextMessage?.text ||
    message.imageMessage?.caption ||
    message.videoMessage?.caption ||
    message.buttonsResponseMessage?.selectedDisplayText ||
    message.listResponseMessage?.title ||
    message.ephemeralMessage?.message?.conversation ||
    message.ephemeralMessage?.message?.extendedTextMessage?.text ||
    ""
  );
}

/** Phone digits for a chat: prefer a phone-number JID over a LID. */
async function phoneFor(sock, key) {
  const candidates = [key.remoteJid, key.remoteJidAlt, key.senderPn, key.participantAlt].filter(Boolean);
  const pn = candidates.find((jid) => jid.endsWith("@s.whatsapp.net"));
  if (pn) return pn.split("@")[0].split(":")[0];
  const lid = candidates.find((jid) => jid.endsWith("@lid"));
  if (lid && sock.signalRepository?.lidMapping?.getPNForLID) {
    try {
      const mapped = await sock.signalRepository.lidMapping.getPNForLID(lid);
      if (mapped) return String(mapped).split("@")[0].split(":")[0];
    } catch { /* unknown mapping */ }
  }
  return null;
}

async function forwardInbound(org, sock, msg) {
  const jid = msg.key?.remoteJid || "";
  if (!INBOUND_URL || msg.key?.fromMe) return;
  if (jid.endsWith("@g.us") || jid === "status@broadcast" || jid.endsWith("@newsletter") || jid.endsWith("@broadcast")) return;
  const text = messageText(msg.message).trim();
  if (!text) return console.log(`inbound skipped: no text (kind=${Object.keys(msg.message || {}).join(",") || "none"}, stub=${msg.messageStubType ?? "-"})`);
  const phone = await phoneFor(sock, msg.key);
  if (!phone) return console.log("inbound skipped: no phone number for this chat");
  const res = await fetch(INBOUND_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Bridge-Token": TOKEN },
    body: JSON.stringify({
      organization_id: Number(org),
      from: phone,
      jid,
      name: msg.pushName || null,
      text,
      message_id: msg.key.id,
      timestamp: Number(msg.messageTimestamp || 0),
    }),
  });
  console.log(`inbound forwarded -> API ${res.status}`);
}

async function send(org, to, text, jid) {
  const s = sessions.get(org);
  if (!s || s.status !== "connected") throw Object.assign(new Error("WhatsApp is not connected. Scan the QR code first."), { status: 409 });
  const digits = String(to || "").replace(/\D/g, "");
  if (jid && !/@(s\.whatsapp\.net|lid)$/.test(jid)) throw Object.assign(new Error("Invalid chat address."), { status: 400 });
  if (!jid && (digits.length < 8 || digits.length > 15)) throw Object.assign(new Error("Enter the number with country code, e.g. 919876543210."), { status: 400 });
  const job = s.queue.then(async () => {
    const wait = s.lastSend + MIN_SEND_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    let target = jid;
    if (!target) {
      const [found] = await s.sock.onWhatsApp(digits);
      if (!found?.exists) throw Object.assign(new Error(`${digits} is not on WhatsApp.`), { status: 400 });
      target = found.jid;
    }
    const result = await s.sock.sendMessage(target, { text });
    s.lastSend = Date.now();
    return result?.key?.id || "";
  });
  s.queue = job.catch(() => {});
  return job;
}

async function logout(org) {
  const s = sessions.get(org);
  try {
    await s?.sock?.logout();
  } catch { /* already gone */ }
  sessions.delete(org);
  rmSync(sessionDir(org), { recursive: true, force: true });
}

function reply(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 64 * 1024) throw Object.assign(new Error("Body too large"), { status: 413 });
  }
  return raw ? JSON.parse(raw) : {};
}

createServer(async (req, res) => {
  try {
    if (req.headers["x-bridge-token"] !== TOKEN) return reply(res, 401, { error: "unauthorized" });
    const match = req.url.match(/^\/sessions\/(\d+)(\/start|\/send|\/logout|\/typing)?$/);
    if (req.url === "/health") return reply(res, 200, { ok: true });
    if (!match) return reply(res, 404, { error: "not found" });
    const [, org, action] = match;
    if (req.method === "GET" && !action) return reply(res, 200, publicState(org));
    if (req.method === "POST" && action === "/start") {
      await start(org);
      return reply(res, 200, publicState(org));
    }
    if (req.method === "POST" && action === "/send") {
      const { to, text, jid } = await readJson(req);
      if (!text) return reply(res, 400, { error: "Message text is empty." });
      return reply(res, 200, { id: await send(org, to, String(text).slice(0, 4096), jid || null) });
    }
    if (req.method === "POST" && action === "/typing") {
      // Show "typing…" (composing) or clear it in a chat; best effort.
      const { jid, typing } = await readJson(req);
      const s = sessions.get(org);
      if (s?.status === "connected" && /@(s\.whatsapp\.net|lid)$/.test(jid || "")) {
        try {
          await s.sock.sendPresenceUpdate(typing ? "composing" : "paused", jid);
        } catch { /* presence is cosmetic */ }
      }
      return reply(res, 200, { ok: true });
    }
    if (req.method === "POST" && action === "/logout") {
      await logout(org);
      return reply(res, 200, publicState(org));
    }
    return reply(res, 405, { error: "method not allowed" });
  } catch (err) {
    return reply(res, err?.status || 500, { error: String(err?.message || err) });
  }
}).listen(PORT, "127.0.0.1", () => {
  console.log(`WhatsApp bridge on 127.0.0.1:${PORT}`);
  // Reconnect workspaces that were linked before a restart.
  for (const org of readdirSync(SESSIONS_DIR)) {
    if (/^\d+$/.test(org) && existsSync(join(sessionDir(org), "creds.json"))) {
      start(org).catch((err) => console.error(`restore ${org} failed`, err));
    }
  }
});
