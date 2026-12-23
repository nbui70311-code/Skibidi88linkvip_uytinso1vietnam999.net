import { getStore } from "@netlify/blobs";
import { randomUUID, randomInt } from "node:crypto";

// Phải trùng với ADMIN_HASH trong index.html (hoặc đặt biến môi trường ADMIN_HASH trên Netlify)
const ADMIN = "admin";
const ADMIN_HASH =
  (typeof Netlify !== "undefined" && Netlify.env.get("ADMIN_HASH")) ||
  "50b1249fd0d9b22669617d5365730e605927db35a028117e604582302dabc625";

const json = (o, status = 200) =>
  new Response(JSON.stringify(o), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

export default async (req) => {
  if (req.method !== "POST") return json({ ok: false, err: "method" }, 405);
  const path = new URL(req.url).pathname.replace(/^\/(\.netlify\/functions\/)?api\/?/, "");
  let b;
  try { b = await req.json(); } catch { return json({ ok: false, err: "bad json" }, 400); }

  const store = getStore({ name: "skibidi88", consistency: "strong" });
  if (path === "lottery") {
    const now = Date.now(), cur = Math.floor(now / 600000);
    const ask = [...new Set((Array.isArray(b.rounds) ? b.rounds : []).map(Number))]
      .filter((r) => Number.isInteger(r) && r < cur && r >= cur - 1008).slice(0, 30);
    const res = {};
    await Promise.all(ask.map(async (r) => {
      let v = await store.get("lot3:" + r, { type: "json" });
      if (v === null) {
        // 27 lần quay: ĐB, Nhất, 2 Nhì, 6 Ba (5 số) · 4 Tư, 6 Năm (4 số) · 3 Sáu (3 số) · 4 Bảy (2 số)
        const d = [[10, 5], [4, 4], [6, 4], [3, 3], [4, 2]].flatMap(([n, len]) =>
          Array.from({ length: n }, () => String(randomInt(10 ** len)).padStart(len, "0")));
        const set = new Set();
        while (set.size < 8) set.add(1 + randomInt(20));
        const L = "ABCDEFGHKLMNPQRSTUVXYZ";
        const c = L[randomInt(L.length)] + L[randomInt(L.length)];
        await store.setJSON("lot3:" + r, { d, k: [...set].sort((x, y) => x - y), c }, { onlyIfNew: true });
        v = await store.get("lot3:" + r, { type: "json" });
      }
      res[r] = v;
    }));
    const t = b.buy, who = name(b.u);
    if (who && t && Number(t.r) === cur) await store.setJSON("ltb:" + cur + ":" + who, { u: who, n: String(t.n).slice(0, 5), bet: Number(t.bet) || 0 });
    return json({ ok: true, now, res, players: await feed("ltb:" + cur + ":") });
  }
  const name = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9_.-]/g, "").slice(0, 20);
  const feed = async (prefix) => {
    const { blobs } = await store.list({ prefix });
    return (await Promise.all(blobs.slice(0, 20).map((x) => store.get(x.key, { type: "json" })))).filter(Boolean);
  };
  if (path === "av") { // Aviator chung: máy chủ giữ giờ bay và điểm nổ
    const now = Date.now(), K = 0.11;
    const boom = (c) => c.start + (Math.log(c.crash) / K) * 1000;
    let c = await store.get("av", { type: "json" });
    if (!c || now >= boom(c) + 3000) {
      const r = randomInt(1e9) / 1e9;
      const crash = r < 0.12 ? 1 : Math.max(1, Math.min(5000, Math.floor(Math.pow(1 - (r - 0.12) / 0.88, -1 / 1.5) * 100) / 100));
      const id = c ? c.id + 1 : 1;
      const hist = c ? [c.crash, ...c.hist].slice(0, 14) : [];
      await store.setJSON("avn:" + id, { id, start: now + 7000, crash, hist }, { onlyIfNew: true });
      c = await store.get("avn:" + id, { type: "json" });
      await store.setJSON("av", c);
    }
    const flyingM = Math.exp((K * Math.max(0, now - c.start)) / 1000);
    const who = name(b.u), key = "avb:" + c.id + ":" + who;
    let cash = null;
    if (b.cash && Number(b.rid) === c.id && now >= c.start) {
      const m = Number(b.at) || Math.floor(flyingM * 100) / 100;
      cash = m >= 1 && m <= flyingM + 0.02 && m <= c.crash ? m : 0;
      if (cash && who) await store.setJSON(key, { u: who, bet: Number(b.bet) || 0, m: cash });
    } else if (who && Number(b.bet) > 0 && now < c.start) await store.setJSON(key, { u: who, bet: Number(b.bet) });
    const over = now >= boom(c);
    return json({ ok: true, now, id: c.id, start: c.start, crash: over ? c.crash : null, hist: c.hist, cash, players: await feed("avb:" + c.id + ":") });
  }
  const u = String(b.u || "").trim().toLowerCase();
  const h = String(b.h || "");
  const getAcc = (name) => store.get("acc:" + name, { type: "json" });

  // Tối đa 5 tài khoản cho mỗi thiết bị (định danh thiết bị do trình duyệt gửi lên)
  const MAX_DEV = 5;
  const dev = String(b.d || "").toLowerCase();
  const devOk = /^[a-z0-9]{16,64}$/.test(dev);
  const devKey = "dev:" + dev;
  const devCheck = async (name) => {
    if (!devOk) return { err: "device" };
    const list = (await store.get(devKey, { type: "json" })) || [];
    if (!list.includes(name) && list.length >= MAX_DEV) return { err: "devlimit" };
    return { list };
  };
  const devAdd = async (name, list) => {
    if (!list.includes(name)) await store.setJSON(devKey, [...list, name]);
  };


  // Mỗi lần đăng nhập tạo một "phiên" mới; thiết bị đăng nhập sau cùng là thiết bị duy nhất được ghi dữ liệu.
  // Nhờ vậy số dư luôn đi theo tài khoản và không bị thiết bị cũ ghi đè.
  const newSession = async (name) => {
    const sid = randomUUID();
    await store.setJSON("sess:" + name, { sid, t: Date.now() });
    return sid;
  };

  /* ---------- Đăng ký / Đăng nhập ---------- */
  if (path === "auth") {
    if (b.mode === "login") {
      if (u === ADMIN) return h === ADMIN_HASH ? json({ ok: true, acc: { created: 0, ban: null } }) : json({ ok: false });
      const a = await getAcc(u);
      if (!a || a.h !== h) return json({ ok: false });
      const dc = await devCheck(u);
      if (dc.err) return json({ ok: false, err: dc.err });
      await devAdd(u, dc.list);
      const save = await store.get("save:" + u, { type: "json" });
      const sid = await newSession(u);
      return json({ ok: true, acc: { created: a.created, ban: a.ban || null }, save: save || null, sid });
    }
    if (b.mode === "reg") {
      if (!/^[a-z0-9_]{3,16}$/.test(u) || u === ADMIN || !/^[0-9a-f]{16,128}$/i.test(h))
        return json({ ok: false, err: "invalid" });
      const dc = await devCheck(u);
      if (dc.err) return json({ ok: false, err: dc.err });
      const acc = { h, created: Date.now(), ban: null };
      const r = await store.setJSON("acc:" + u, acc, { onlyIfNew: true });
      if (r && r.modified === false) return json({ ok: false, err: "exists" });
      await devAdd(u, dc.list);
      const sid = await newSession(u);
      return json({ ok: true, acc: { created: acc.created, ban: null }, save: null, sid });
    }
    return json({ ok: false }, 400);
  }

  /* ---------- Đồng bộ định kỳ ---------- */
  if (path === "sync") {
    if (u === ADMIN) {
      if (h !== ADMIN_HASH) return json({ ok: false }, 401);
      const { blobs } = await store.list({ prefix: "acc:" });
      const accounts = {}, pres = {}, saves = {};
      await Promise.all(blobs.map(async ({ key }) => {
        const n = key.slice(4);
        const [a, p, s] = await Promise.all([
          store.get(key, { type: "json" }),
          store.get("pres:" + n, { type: "json" }),
          store.get("save:" + n, { type: "json" }),
        ]);
        if (a) accounts[n] = { created: a.created, ban: a.ban || null };
        if (p) pres[n] = p;
        if (s) saves[n] = s;
      }));
      return json({ ok: true, accounts, pres, saves, now: Date.now() });
    }
    const a = await getAcc(u);
    if (!a || a.h !== h) return json({ ok: false, gone: true }, 401);
    // Đã có thiết bị khác đăng nhập sau: phiên này hết hiệu lực, không được ghi đè dữ liệu
    const sess = await store.get("sess:" + u, { type: "json" });
    if (sess && sess.sid !== String(b.sid || "")) return json({ ok: false, kicked: true }, 401);

    let ver = 0, conflict = null;
    if (b.save && typeof b.save === "object") {
      const bv = Math.max(0, Math.floor(Number(b.bv)) || 0); // phiên bản dữ liệu mà thiết bị đang giữ
      for (let i = 0; i < 3; i++) {
        const cur = await store.getWithMetadata("save:" + u, { type: "json" });
        const cv = cur && cur.data ? Math.max(0, Math.floor(Number(cur.data._v)) || 0) : 0;
        if (cur && cur.data && cv > bv) { conflict = cur.data; break; } // máy chủ có bản mới hơn
        const s = JSON.stringify({ ...b.save, _v: cv + 1 });
        if (s.length >= 400000) break;
        const r = cur && cur.data
          ? await store.set("save:" + u, s, { onlyIfMatch: cur.etag })
          : await store.set("save:" + u, s, { onlyIfNew: true });
        if (r && r.modified) { ver = cv + 1; break; }
      }
    }
    if (!b.save) { // admin vừa sửa dữ liệu: đẩy bản mới xuống máy đang đứng yên
      const d = await store.get("save:" + u, { type: "json" });
      if (d && (d._v || 0) > (Number(b.bv) || 0)) conflict = d;
    }
    await store.setJSON("pres:" + u, {
      t: Date.now(),
      v: String(b.v || "").slice(0, 20),
      b: Number(b.b) || 0,
    });
    if (conflict) return json({ ok: true, ban: a.ban || null, conflict: true, save: conflict });
    return json({ ok: true, ban: a.ban || null, saved: ver > 0, v: ver });
  }

  /* ---------- Quản trị: khóa / mở khóa ---------- */
  if (path === "admin") {
    if (h !== ADMIN_HASH || u !== ADMIN) return json({ ok: false }, 401);
    const t = String(b.target || "").toLowerCase();
    const a = await getAcc(t);
    if (!a) return json({ ok: false, err: "nouser" }, 404);
    // Quyền mới cần thêm khóa bí mật ADMIN_KEY (chỉ nằm trên Netlify, không có trong mã nguồn)
    if (["money", "spins", "resetpw", "delete"].includes(b.action)) {
      const key = typeof Netlify !== "undefined" && Netlify.env.get("ADMIN_KEY");
      if (!key || String(b.key || "") !== key) return json({ ok: false, err: "key" }, 403);
      if (b.action === "delete") {
        await Promise.all(["acc:", "save:", "pres:", "sess:"].map((p) => store.delete(p + t)));
      } else if (b.action === "resetpw") {
        if (!/^[0-9a-f]{64}$/.test(String(b.newh))) return json({ ok: false }, 400);
        a.h = b.newh;
        await store.setJSON("acc:" + t, a);
      } else {
        const n = Math.trunc(Number(b.amount));
        if (!Number.isSafeInteger(n)) return json({ ok: false }, 400);
        const s = (await store.get("save:" + t, { type: "json" })) || { balance: 10000 };
        const f = b.action === "money" ? "balance" : "spins";
        s[f] = Math.max(0, (Number(s[f]) || 0) + n);
        s._v = (Number(s._v) || 0) + 1;
        await store.setJSON("save:" + t, s);
      }
      return json({ ok: true });
    }
    if (b.action === "ban") {
      const until = Number(b.until) || 9e15;
      a.ban = { until, reason: String(b.reason || "").slice(0, 120) };
    } else if (b.action === "unban") a.ban = null;
    else return json({ ok: false }, 400);
    await store.setJSON("acc:" + t, a);
    return json({ ok: true });
  }

  return json({ ok: false, err: "not found" }, 404);
};

export const config = { path: "/api/*" };
