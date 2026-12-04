// mergeTotals (aggregato mensile della vista anno) e la cache dei giorni passati.
const fs = require("fs");
const vm = require("vm");

// Percorso dei file da provare: ricavato da dove sta questo banco, cosi' la
// cartella si puo' spostare o clonare altrove senza toccare niente.
const path = require("path");
const WWW = path.join(__dirname, "..", "ocpp_wallbox_mqtt", "rootfs", "var", "www");

const P = path.join(WWW, "history.js");
const src = fs.readFileSync(P, "utf8");

function grab(name) {
  const i = src.indexOf(`function ${name}(`);
  if (i < 0) throw new Error("manca " + name);
  let depth = 0, started = false;
  for (let k = i; k < src.length; k++) {
    if (src[k] === "{") { depth++; started = true; }
    else if (src[k] === "}") { depth--; if (started && depth === 0) return src.slice(i, k + 1); }
  }
}

const store = {};
const ctx = {
  console, JSON,
  localStorage: {
    data: store,
    getItem(k) { return k in this.data ? this.data[k] : null; },
    setItem(k, v) { this.data[k] = v; },
  },
  window: {
    OCPP_WALLBOX_NAMES: { wallbox01: "giardino", wallbox02: "garage" },
    OCPP_PRICES: { import: [], export: [], currency: "€" },
    OCPP_GRID_FACTORS: {},
  },
};
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext('const DAY_CACHE = "ocppDayTotals1:";', ctx);
vm.runInContext(grab("ymdParts"), ctx);
for (const f of ["mergeKwhByWallbox", "mergeMoney", "gridFactors", "wallboxFactor", "priceTables",
                 "priceFingerprint", "dayCacheKey", "todayYmd", "cachedTotals",
                 "storeTotals", "mergeTotals"]) {
  vm.runInContext(grab(f), ctx);
}

let ok = true;
const check = (name, got, want) => {
  const good = JSON.stringify(got) === JSON.stringify(want);
  ok = ok && good;
  console.log(`${good ? "ok " : "NO "} ${name.padEnd(48)} -> ${JSON.stringify(got)}`);
};

const g = (ev1, ev2, pv1, pv2, evMax) => ({
  hasData: true, chargeKwh: ev1 + ev2, solarKwh: 20, importKwh: 3, exportKwh: 5,
  pvChargedKwh: pv1 + pv2, evMaxKw: evMax, pvMaxKw: 5, sessionCount: 2,
  chargeByWb: { wallbox01: ev1, wallbox02: ev2 },
  pvChargedByWb: { wallbox01: pv1, wallbox02: pv2 },
});
const vuoto = { hasData: false, chargeKwh: 0, solarKwh: 0, importKwh: 0, exportKwh: 0 };

console.log("--- aggregato di un mese ---");
let m = ctx.mergeTotals([g(10, 5, 8, 2, 7), vuoto, g(6, 4, 3, 1, 9)]);
check("kWh sommati", m.chargeKwh, 25);
check("massimo, non somma", m.evMaxKw, 9);
check("sessioni sommate", m.sessionCount, 4);
check("scomposizione kWh", m.chargeByWb, { wallbox01: 16, wallbox02: 9 });
check("scomposizione FV", m.pvChargedByWb, { wallbox01: 11, wallbox02: 3 });
check("i giorni vuoti non contano", m.hasData, true);

const senza = g(6, 4, 3, 1, 9);
senza.pvChargedByWb = null;
m = ctx.mergeTotals([g(10, 5, 8, 2, 7), senza]);
check("un giorno senza FV per wallbox annulla lo split", m.pvChargedByWb, null);
check("ma i kWh per wallbox restano", m.chargeByWb, { wallbox01: 16, wallbox02: 9 });

check("mese senza dati", ctx.mergeTotals([vuoto, vuoto]).hasData, false);
check("mese vuoto", ctx.mergeTotals([]).hasData, false);

console.log("--- cache dei giorni ---");
const ieri = "20260101";
const oggi = ctx.todayYmd();
ctx.storeTotals(ieri, g(1, 2, 1, 1, 3));
// la chiave contiene fattori e impronta del listino: si chiede a lei
check("giorno passato: salvato", !!store[ctx.dayCacheKey(ieri)], true);
check("giorno passato: riletto", ctx.cachedTotals(ieri).chargeKwh, 3);

ctx.storeTotals(oggi, g(9, 9, 9, 9, 9));
check("oggi non si mette in cache", store[ctx.dayCacheKey(oggi)], undefined);
check("oggi non si legge dalla cache", ctx.cachedTotals(oggi), null);
check("giorno mai visto", ctx.cachedTotals("20250101"), null);

// localStorage che esplode (finestra privata): non deve far saltare niente
ctx.localStorage.setItem = () => { throw new Error("bloccato"); };
ctx.localStorage.getItem = () => { throw new Error("bloccato"); };
let crash = false;
try { ctx.storeTotals("20260102", g(1, 1, 1, 1, 1)); ctx.cachedTotals("20260102"); }
catch (e) { crash = true; }
check("storage non disponibile: nessun errore", crash, false);

console.log(ok ? "TUTTO OK" : "QUALCOSA NON TORNA");
