// sessionTotal letta dai file VERI: 26/09 (confini sporchi) e 25/08 (pulito).
const fs = require("fs");
const vm = require("vm");

// Percorso dei file da provare: ricavato da dove sta questo banco, cosi' la
// cartella si puo' spostare o clonare altrove senza toccare niente.
const path = require("path");
const WWW = path.join(__dirname, "..", "ocpp_wallbox_mqtt", "rootfs", "var", "www");

const W = "s:/cristiano/ocpp-wallbox-mqtt/ocpp_wallbox_mqtt/rootfs/var/www/";
const src = fs.readFileSync(W + "history.js", "utf8");

function grab(name) {
  const i = src.indexOf(`function ${name}(`);
  if (i < 0) throw new Error("manca " + name);
  let depth = 0, started = false;
  for (let k = i; k < src.length; k++) {
    if (src[k] === "{") { depth++; started = true; }
    else if (src[k] === "}") { depth--; if (started && depth === 0) return src.slice(i, k + 1); }
  }
}
const ctx = { console };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(grab("lastInWindow"), ctx);
vm.runInContext(grab("sessionTotal"), ctx);

// serie col 10 (kWh) e col 11 (FV) come le costruisce parseChargeDat
function serie(file, wallbox) {
  const kwh = [], pv = [], ctxRows = [];
  for (const line of fs.readFileSync(W + "data/2026/" + file, "utf8").split("\n")) {
    const p = line.split("\t");
    if (p.length < 13) continue;
    if (wallbox && p[9] !== wallbox) continue;
    const x = parseInt(p[0], 10) * 1000;
    const a = parseFloat(p[10]), b = parseFloat(p[11]);
    if (Number.isFinite(a)) kwh.push({ x, y: a });
    if (Number.isFinite(b)) pv.push({ x, y: b });
    if (p[12]) ctxRows.push({ x, ctx: p[12], kwh: a, pv: b });
  }
  return { kwh, pv, ctxRows };
}

let ok = true;
const check = (name, got, want) => {
  const good = got === want;
  ok = ok && good;
  console.log(`${good ? "ok " : "NO "} ${name.padEnd(52)} -> ${got}${good ? "" : "  (atteso " + want + ")"}`);
};

// ---------------------------------------------------------------- 26/09 ----
const d = serie("20260926_charge.dat", "wallbox01");
const T = (h, m, s) => { const x = new Date(d.kwh[0].x); x.setHours(h, m, s, 0); return x.getTime(); };

// finestre volutamente larghe: includono sia la riga di apertura della
// sessione successiva sia le righe di chiusura col contatore azzerato
const s1 = [T(13, 21, 57), T(17, 25, 58)];
const s2 = [T(17, 25, 49), T(17, 49, 6)];

console.log("--- 26/09, due sessioni con i confini nello stesso secondo ---");
console.log("ultimo campione (come prima):",
  "S1 kWh", ctx.lastInWindow(d.kwh, ...s1), "FV", ctx.lastInWindow(d.pv, ...s1),
  "| S2 kWh", ctx.lastInWindow(d.kwh, ...s2), "FV", ctx.lastInWindow(d.pv, ...s2));

const g1 = { kwh: ctx.sessionTotal(d.kwh, ...s1), pv: ctx.sessionTotal(d.pv, ...s1) };
const g2 = { kwh: ctx.sessionTotal(d.kwh, ...s2), pv: ctx.sessionTotal(d.pv, ...s2) };
console.log("sessionTotal:            ",
  "S1 kWh", g1.kwh, "FV", g1.pv, "| S2 kWh", g2.kwh, "FV", g2.pv);

check("S1 kWh (era 0: prendeva la riga di apertura della S2)", g1.kwh, 14.439);
check("S1 FV", g1.pv, 14.277);
check("S2 kWh", g2.kwh, 0.544);
check("S2 FV (col massimo sarebbe stato 14.277)", g2.pv, 0.427);

const evTot = +(g1.kwh + g2.kwh).toFixed(2);
const pvTot = +(g1.pv + g2.pv).toFixed(2);
check("EV Total del giorno (era 0.54)", evTot, 14.98);
check("PV Charged del giorno", pvTot, 14.70);
check("PV % (era 2703%)", Math.round(pvTot / evTot * 100) + "%", "98%");

// ---------------------------------------------------------------- 25/08 ----
console.log("--- 25/08, sessione pulita: il risultato non deve cambiare ---");
const e = serie("20260825_charge.dat", "wallbox01");
const w = [e.kwh[0].x, e.kwh[e.kwh.length - 1].x];
check("kWh (ultimo campione dava 0 per l'azzeramento finale)",
      ctx.sessionTotal(e.kwh, ...w), 0.927);
check("FV", ctx.sessionTotal(e.pv, ...w), 0.835);
check("FV non supera i kWh", ctx.sessionTotal(e.pv, ...w) <= ctx.sessionTotal(e.kwh, ...w), true);

// ---------------------------------------------------- casi degeneri --------
console.log("--- casi limite ---");
const S = (vals) => vals.map((y, i) => ({ x: i * 1000, y }));
check("serie senza zeri: si tiene il massimo", ctx.sessionTotal(S([3, 5, 4]), 0, 9e9), 5);
check("tutta a zero", ctx.sessionTotal(S([0, 0]), 0, 9e9), 0);
check("finestra vuota", ctx.sessionTotal(S([1, 2]), 10e9, 11e9), null);
check("serie vuota", ctx.sessionTotal([], 0, 9e9), null);

console.log(ok ? "TUTTO OK" : "QUALCOSA NON TORNA");
