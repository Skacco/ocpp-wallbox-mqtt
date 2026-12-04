// Fattori di calibrazione: quelli di rete e quello delle wallbox.
// Lettura, valori assurdi, chiave di cache, effetto sui kWh - e dove il
// fattore delle wallbox NON deve arrivare.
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

// factors: i due di rete (undefined = opzione assente)
// wbf: quello delle wallbox (undefined = opzione assente)
function ctxWith(factors, wbf) {
  const store = {};
  const win = { OCPP_PRICES: { import: [], export: [], currency: "€" } };
  if (factors !== undefined) win.OCPP_GRID_FACTORS = factors;
  if (wbf !== undefined) win.OCPP_WALLBOX_FACTOR = wbf;

  const c = {
    console, JSON,
    window: win,
    localStorage: {
      getItem(k) { return k in store ? store[k] : null; },
      setItem(k, v) { store[k] = v; },
    },
    store,
  };
  c.globalThis = c;
  vm.createContext(c);
  vm.runInContext('const DAY_CACHE = "ocppDayTotals1:";', c);
  vm.runInContext(grab("ymdParts"), c);
  for (const f of ["gridFactors", "wallboxFactor", "priceTables", "priceFingerprint",
                   "dayCacheKey", "todayYmd", "cachedTotals", "storeTotals",
                   "energyAt", "sessionTotal", "buildSessionsMeta",
                   "sumSessionPv", "kwhByWallbox", "pvKwhByWallbox"]) {
    vm.runInContext(grab(f), c);
  }
  return c;
}

let ok = true;
const check = (name, got, want) => {
  const good = JSON.stringify(got) === JSON.stringify(want);
  ok = ok && good;
  console.log(`${good ? "ok " : "NO "} ${name.padEnd(48)} -> ${JSON.stringify(got)}`);
};

console.log("--- lettura dei fattori di rete ---");
check("valori normali", ctxWith({ import: 0.97, export: 0.93 }).gridFactors(), { imp: 0.97, exp: 0.93 });
check("assenti: neutri", ctxWith(undefined).gridFactors(), { imp: 1, exp: 1 });
check("zero: neutro, non azzera tutto", ctxWith({ import: 0, export: 0 }).gridFactors(), { imp: 1, exp: 1 });
check("negativi: neutri", ctxWith({ import: -1, export: -2 }).gridFactors(), { imp: 1, exp: 1 });
check("stringhe dalle opzioni", ctxWith({ import: "0.97", export: "0.93" }).gridFactors(), { imp: 0.97, exp: 0.93 });
check("uno solo impostato", ctxWith({ import: 0.97 }).gridFactors(), { imp: 0.97, exp: 1 });

console.log("--- lettura del fattore delle wallbox ---");
check("valore normale", ctxWith(undefined, 0.98).wallboxFactor(), 0.98);
check("assente: neutro", ctxWith(undefined, undefined).wallboxFactor(), 1);
check("zero: neutro, non azzera i report", ctxWith(undefined, 0).wallboxFactor(), 1);
check("negativo: neutro, non ribalta i segni", ctxWith(undefined, -0.98).wallboxFactor(), 1);
check("stringa dalle opzioni", ctxWith(undefined, "0.98").wallboxFactor(), 0.98);
check("non numerico: neutro", ctxWith(undefined, "boh").wallboxFactor(), 1);

console.log("--- effetto sui kWh di rete ---");
const f = ctxWith({ import: 0.97, export: 0.93 }).gridFactors();
check("import 10 kWh -> 9.70", +(10 * f.imp).toFixed(2), 9.7);
check("export 10 kWh -> 9.30", +(10 * f.exp).toFixed(2), 9.3);
// in euro il fattore viaggia dentro i kWh, quindi si compone col prezzo
check("export 10 kWh a 0.10 -> 0.93", +(10 * f.exp * 0.10).toFixed(2), 0.93);

console.log("--- cache: i fattori fanno parte della chiave ---");
const a = ctxWith({ import: 0.97, export: 0.93 });
const b = ctxWith({ import: 1.0, export: 1.0 });
check("chiavi diverse per fattori diversi",
      a.dayCacheKey("20260101") !== b.dayCacheKey("20260101"), true);
check("chiave stabile", a.dayCacheKey("20260101"), a.dayCacheKey("20260101"));

// un giorno salvato con certi fattori non deve ricomparire cambiandoli
a.storeTotals("20260101", { importKwh: 9.7, hasData: true });
check("riletto con gli stessi fattori", a.cachedTotals("20260101").importKwh, 9.7);
const c = ctxWith({ import: 1.0, export: 1.0 });
c.store[a.dayCacheKey("20260101")] = JSON.stringify({ importKwh: 9.7, hasData: true });
check("con fattori diversi non si riusa", c.cachedTotals("20260101"), null);

// stessa regola per quello delle wallbox: senza, i giorni gia' calcolati
// resterebbero ai numeri di prima della taratura
const w98 = ctxWith(undefined, 0.98);
const w100 = ctxWith(undefined, 1.0);
check("chiave diversa cambiando il fattore wallbox",
      w98.dayCacheKey("20260101") !== w100.dayCacheKey("20260101"), true);
check("assente e 1.0 sono la stessa chiave",
      ctxWith(undefined, undefined).dayCacheKey("20260101"), w100.dayCacheKey("20260101"));
w98.store[w100.dayCacheKey("20260101")] = JSON.stringify({ chargeKwh: 10, hasData: true });
check("il giorno tarato prima non si riusa", w98.cachedTotals("20260101"), null);

console.log("--- i kWh di sessione nascono gia' calibrati ---");

// due ricariche, due wallbox, col formato nuovo (col 10 e col 11)
const sessioni = [
  { start: 100, end: 400, wb: "giardino" },
  { start: 500, end: 800, wb: "garage" }
];
function datiCarica() {
  const byWb = new Map();
  byWb.set("giardino", {
    sessionKwh:   [{ x: 100, y: 0 }, { x: 200, y: 5 }, { x: 400, y: 10 }],
    sessionPvKwh: [{ x: 100, y: 0 }, { x: 400, y: 4 }]
  });
  byWb.set("garage", {
    sessionKwh:   [{ x: 500, y: 0 }, { x: 800, y: 20 }],
    sessionPvKwh: [{ x: 500, y: 0 }, { x: 800, y: 5 }]
  });
  return { byWb, evEnergy: [] };
}

const crudo = ctxWith(undefined, undefined).buildSessionsMeta(sessioni, datiCarica());
check("senza fattore: i kWh del contatore", crudo.map(s => s.kwh), [10, 20]);
check("senza fattore: il solare del contatore", crudo.map(s => s.pvKwh), [4, 5]);

const ctxT = ctxWith(undefined, 0.98);
const metaT = ctxT.buildSessionsMeta(sessioni, datiCarica());
check("0.98: caricato", metaT.map(s => +s.kwh.toFixed(3)), [9.8, 19.6]);
check("0.98: solare", metaT.map(s => +s.pvKwh.toFixed(3)), [3.92, 4.9]);
check("totale caricato", +metaT.reduce((acc, s) => acc + s.kwh, 0).toFixed(2), 29.4);
check("totale solare", +ctxT.sumSessionPv(metaT).toFixed(2), 8.82);
check("scomposizione per wallbox",
      Object.fromEntries(Object.entries(ctxT.kwhByWallbox(metaT))
        .map(([k, v]) => [k, +v.toFixed(2)])),
      { giardino: 9.8, garage: 19.6 });
check("solare per wallbox",
      Object.fromEntries(Object.entries(ctxT.pvKwhByWallbox(metaT))
        .map(([k, v]) => [k, +v.toFixed(2)])),
      { giardino: 3.92, garage: 4.9 });

// Il fattore e' una scala, non una ripartizione: la quota solare non si muove
const ctxC = ctxWith(undefined, undefined);
const metaC = ctxC.buildSessionsMeta(sessioni, datiCarica());
const quota = (ctx, meta) =>
  +(ctx.sumSessionPv(meta) / meta.reduce((acc, s) => acc + s.kwh, 0) * 100).toFixed(4);
check("la quota solare non cambia", quota(ctxT, metaT), quota(ctxC, metaC));

// Un valore che manca resta mancante: moltiplicato diventerebbe zero, e zero
// vuol dire "non ha caricato", che e' un'altra cosa da "non si sa"
const vuoto = ctxWith(undefined, 0.98)
  .buildSessionsMeta([{ start: 100, end: 400, wb: "giardino" }],
                     { byWb: new Map(), evEnergy: [] });
check("kWh non registrati: restano null", vuoto[0].kwh, null);
check("solare non registrato: resta null", vuoto[0].pvKwh, null);

console.log("--- dove il fattore NON deve arrivare ---");

// La stima del solare sui file vecchi confronta la potenza della wallbox con
// quella di rete: il fattore va in coda alla stima, non dentro al confronto,
// se no cambierebbe la ripartizione invece della scala. Qui si guarda il
// sorgente: quelle righe stanno in funzioni che vogliono fetch.
const usi = src.split("\n").filter(r => r.includes("wallboxFactor"));

check("il fattore si legge in un posto solo",
      usi.filter(r => r.includes("function wallboxFactor")).length, 1);
check("la stima lo applica in coda, in tutte e due le viste",
      usi.filter(r => r.includes("pvChargedKwh *= wallboxFactor()")).length, 2);
check("dentro min(EV, EV - rete) non entra",
      /Math\.min\([^)]*wallboxFactor/.test(src), false);

// Le potenze sono letture istantanee, non totali: come la curva Grid Power
// che i fattori di rete gia' non toccano.
check("EV Max non e' calibrato", /evMaxKw[^;\n]*wallboxFactor/.test(src), false);
check("le serie di potenza non sono calibrate",
      /evPower[^;\n]*wallboxFactor/.test(src), false);

// In tutto: la definizione, la chiave di cache, l'origine dei kWh di
// sessione e le due stime. Un uso in piu' e' da guardare.
check("nessun altro punto lo applica", usi.length, 5);

console.log(ok ? "TUTTO OK" : "QUALCOSA NON TORNA");
