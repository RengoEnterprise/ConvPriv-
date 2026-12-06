import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";

// Comptes : une variable d'environnement Netlify par compte.
// Valeur = "code" (pseudo par défaut) ou "Pseudo|code".
const ACCOUNT_VARS = [
  { env: "ADMIN_COMPTE", label: "Admin", admin: true },
  { env: "1_COMPTE", label: "Compte 1" },
  { env: "2_COMPTE", label: "Compte 2" },
  { env: "3_COMPTE", label: "Compte 3" },
  { env: "4_COMPTE", label: "Compte 4" },
];

const MAX_MESSAGES = 300;
const MAX_LEN = 2000;
const TOKEN_TTL = 30 * 24 * 3600 * 1000;

function loadAccounts() {
  const list = [];
  for (const a of ACCOUNT_VARS) {
    const raw = (process.env[a.env] || "").trim();
    if (!raw) continue;
    const i = raw.indexOf("|");
    const name = i > 0 ? raw.slice(0, i).trim() : a.label;
    const code = i > 0 ? raw.slice(i + 1).trim() : raw;
    if (!code) continue;
    list.push({ id: a.env, name: name.slice(0, 24), code, admin: !!a.admin });
  }
  return list;
}

function secret(accounts) {
  return (
    process.env.SESSION_SECRET ||
    crypto.createHash("sha256").update("rappelchat|" + accounts.map((a) => a.id + a.code).join("|")).digest("hex")
  );
}

const sign = (data, key) => crypto.createHmac("sha256", key).update(data).digest("base64url");

function safeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function makeToken(acc, key) {
  const payload = Buffer.from(JSON.stringify({ id: acc.id, exp: Date.now() + TOKEN_TTL })).toString("base64url");
  return payload + "." + sign(payload, key);
}

function readToken(req, accounts) {
  const h = req.headers.get("authorization") || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  if (!safeEqual(sig, sign(payload, secret(accounts)))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (!data.exp || data.exp < Date.now()) return null;
    return accounts.find((a) => a.id === data.id) || null;
  } catch {
    return null;
  }
}

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

const publicMe = (a) => ({ id: a.id, name: a.name, admin: a.admin });

export default async (req) => {
  const accounts = loadAccounts();
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^.*?\/api\//, "").split("/").filter(Boolean);

  if (accounts.length === 0) {
    return json({ error: "Aucun compte configuré (variables ADMIN_COMPTE, 1_COMPTE…)." }, 500);
  }

  // ---- Connexion ----
  if (parts[0] === "login" && req.method === "POST") {
    let body = {};
    try { body = await req.json(); } catch {}
    const code = String(body.code || "").trim();
    const acc = code && accounts.find((a) => safeEqual(a.code, code));
    if (!acc) {
      await new Promise((r) => setTimeout(r, 700));
      return json({ error: "Code incorrect." }, 401);
    }
    return json({ token: makeToken(acc, secret(accounts)), user: publicMe(acc) });
  }

  // ---- Tout le reste nécessite d'être connecté ----
  const me = readToken(req, accounts);
  if (!me) return json({ error: "Non autorisé." }, 401);
  if (parts[0] !== "conversations") return json({ error: "Route inconnue." }, 404);

  const store = getStore({ name: "rappelchat", consistency: "strong" });
  const loadConvs = async () => (await store.get("convs", { type: "json" })) || [];
  const saveConvs = (c) => store.setJSON("convs", c);
  const loadMsgs = async (id) => (await store.get("msgs:" + id, { type: "json" })) || [];
  const byId = (id) => accounts.find((a) => a.id === id);

  const view = (c) => {
    const otherId = c.from === me.id ? c.to : c.from;
    return {
      id: c.id,
      status: c.status,
      incoming: c.status === "pending" && c.to === me.id,
      other: byId(otherId)?.name || "?",
      ts: c.ts,
      last: c.last || null,
    };
  };
  const mine = (c) => c.from === me.id || c.to === me.id;

  const [, convId, sub] = parts;
  const method = req.method;

  // GET /conversations  /  POST /conversations {pseudo}
  if (!convId) {
    const convs = await loadConvs();
    if (method === "GET") {
      return json({ convs: convs.filter(mine).map(view), me: publicMe(me) });
    }
    if (method === "POST") {
      let body = {};
      try { body = await req.json(); } catch {}
      const pseudo = String(body.pseudo || "").trim().toLowerCase();
      if (!pseudo) return json({ error: "Écris un pseudo." }, 400);
      const target = accounts.find((a) => a.name.toLowerCase() === pseudo);
      if (!target) return json({ error: "Aucun compte avec ce pseudo." }, 404);
      if (target.id === me.id) return json({ error: "Tu ne peux pas t'inviter toi-même." }, 400);
      const existing = convs.find((c) => (c.from === me.id && c.to === target.id) || (c.from === target.id && c.to === me.id));
      if (existing) {
        if (existing.status === "active") return json({ error: "Vous avez déjà une conversation." }, 409);
        if (existing.to === me.id) return json({ error: target.name + " t'a déjà invité : accepte sa demande." }, 409);
        return json({ error: "Invitation déjà envoyée, en attente de réponse." }, 409);
      }
      const conv = { id: Date.now().toString(36) + crypto.randomBytes(3).toString("hex"), from: me.id, to: target.id, status: "pending", ts: Date.now(), last: null };
      convs.push(conv);
      await saveConvs(convs);
      return json({ ok: true, conv: view(conv) });
    }
    return json({ error: "Méthode non permise." }, 405);
  }

  const convs = await loadConvs();
  const conv = convs.find((c) => c.id === convId);
  if (!conv || !mine(conv)) return json({ error: "Conversation introuvable." }, 404);

  // POST /conversations/:id/accept
  if (sub === "accept" && method === "POST") {
    if (conv.status !== "pending" || conv.to !== me.id) return json({ error: "Rien à accepter." }, 400);
    conv.status = "active";
    conv.ts = Date.now();
    await saveConvs(convs);
    return json({ ok: true });
  }

  // POST /conversations/:id/decline  (refuser, ou annuler sa propre invitation)
  if (sub === "decline" && method === "POST") {
    if (conv.status !== "pending") return json({ error: "Déjà acceptée." }, 400);
    await saveConvs(convs.filter((c) => c.id !== convId));
    return json({ ok: true });
  }

  // DELETE /conversations/:id  (supprime la conversation pour les deux)
  if (!sub && method === "DELETE") {
    await saveConvs(convs.filter((c) => c.id !== convId));
    await store.delete("msgs:" + convId);
    return json({ ok: true });
  }

  // Messages
  if (sub === "messages") {
    if (conv.status !== "active") return json({ error: "Conversation non acceptée." }, 403);

    if (method === "GET") return json({ messages: await loadMsgs(convId) });

    if (method === "POST") {
      let body = {};
      try { body = await req.json(); } catch {}
      const text = String(body.text || "").trim().slice(0, MAX_LEN);
      if (!text) return json({ error: "Message vide." }, 400);
      const msgs = await loadMsgs(convId);
      const msg = {
        id: Date.now().toString(36) + crypto.randomBytes(3).toString("hex"),
        uid: me.id, user: me.name, admin: me.admin, text, ts: Date.now(),
      };
      msgs.push(msg);
      await store.setJSON("msgs:" + convId, msgs.slice(-MAX_MESSAGES));
      conv.last = { text: text.slice(0, 80), ts: msg.ts, uid: me.id };
      await saveConvs(convs);
      return json({ ok: true, message: msg });
    }

    if (method === "DELETE") {
      const mid = url.searchParams.get("mid");
      const msgs = await loadMsgs(convId);
      const target = msgs.find((m) => m.id === mid);
      if (!target) return json({ error: "Message introuvable." }, 404);
      if (target.uid !== me.id) return json({ error: "Tu ne peux supprimer que tes messages." }, 403);
      const rest = msgs.filter((m) => m.id !== mid);
      await store.setJSON("msgs:" + convId, rest);
      const l = rest[rest.length - 1];
      conv.last = l ? { text: l.text.slice(0, 80), ts: l.ts, uid: l.uid } : null;
      await saveConvs(convs);
      return json({ ok: true });
    }
  }

  return json({ error: "Route inconnue." }, 404);
};

export const config = { path: "/api/*" };

