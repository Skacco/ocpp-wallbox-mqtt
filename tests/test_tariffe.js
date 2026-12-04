// Prezzi con data di validita': scelta del prezzo, soldi per giorno, somma di
// periodi a cavallo di un cambio listino.
const fs = require("fs");
const vm = require("vm");

// Percorso dei file da provare: ricavato da dove sta questo banco, cosi' la
// cartella si puo' spostare o clonare altrove senza toccare niente.
const path = require("path");
const WWW = path.join(__dirname, "..", "ocpp_wallbox_mqtt", "rootfs", "var", "www");

const P = process.env.SCRIPT_JS || path.join(WWW, "history.js");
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

// listino: 0.213 dal 1/5, 0.229 dal 1/7; export 0.10 poi 0.07
const LISTINO = {
  import: [{ from: "20260501", price: 0.213 }, { from: "20260701", price: 0.229 }],
  export: [{ from: "20260501", price: 0.10 }, { from: "20260701", price: 0.07 }],
  currency: "€",
};

function ctxWith(prezzi = LISTINO) {
  const c = { console, JSON, Math, window: { OCPP_PRICES: prezzi, OCPP_GRID_FACTORS: {} } };
  c.globalThis = c;
  vm.createContext(c);
  vm.runInContext("let moneyMode = false;", c);
  for (const f of ["priceTables", "priceRowAt", "priceAt", "dayMoney", "mergeMoney",
                   "mergeKwhByWallbox", "gridFactors", "wallboxFactor", "priceFingerprint"]) {
    vm.runInContext(grab(f), c);
  }
  vm.runInContext('const DAY_CACHE = "ocppDayTotals1:";', c);
  vm.runInContext(grab("dayCacheKey"), c);
  return c;
}

let ok = true;
const check = (name, got, want) => {
  const good = JSON.stringify(got) === JSON.stringify(want);
  ok = ok && good;
  console.log(`${good ? "ok " : "NO "} ${name.padEnd(50)} -> ${JSON.stringify(got)}`);
};
const r2 = (v) => +v.toFixed(4);

const c = ctxWith();
const T = c.priceTables();

console.log("--- prezzo valido nel giorno ---");
check("prima della prima riga: vale la prima", c.priceAt(T.imp, "20260101"), 0.213);
check("il giorno stesso della decorrenza", c.priceAt(T.imp, "20260501"), 0.213);
check("in mezzo", c.priceAt(T.imp, "20260615"), 0.213);
check("il giorno del cambio", c.priceAt(T.imp, "20260701"), 0.229);
check("dopo l'ultima riga", c.priceAt(T.imp, "20271231"), 0.229);
check("listino vuoto", c.priceAt([], "20260615"), 0);
check("export segue il suo listino", c.priceAt(T.exp, "20260801"), 0.07);

console.log("--- soldi di un giorno ---");
const g = (ymd) => c.dayMoney(ymd, {
  chargeKwh: 10, pvChargedKwh: 4, importKwh: 20, exportKwh: 30,
  chargeByWb: { wallbox01: 6, wallbox02: 4 },
  pvChargedByWb: { wallbox01: 3, wallbox02: 1 },
});

const giu = g("20260615");   // 0.213 / 0.10
const lug = g("20260715");   // 0.229 / 0.07
check("costo EV a giugno (6 kWh dalla rete)", r2(giu.costEv), r2(6 * 0.213));
check("costo EV a luglio", r2(lug.costEv), r2(6 * 0.229));
check("risparmio FV a giugno", r2(giu.savingPv), r2(4 * 0.213));
check("netto a giugno (0.213 - 0.10)", r2(giu.netPv), r2(4 * 0.113));
check("netto a luglio (0.229 - 0.07)", r2(lug.netPv), r2(4 * 0.159));
check("import a giugno", r2(giu.costImport), r2(20 * 0.213));
check("export a luglio", r2(lug.revenueExport), r2(30 * 0.07));
check("costo per wallbox a giugno",
      { a: r2(giu.costByWb.wallbox01), b: r2(giu.costByWb.wallbox02) },
      { a: r2(3 * 0.213), b: r2(3 * 0.213) });
check("risparmio per wallbox a luglio",
      { a: r2(lug.savingByWb.wallbox01), b: r2(lug.savingByWb.wallbox02) },
      { a: r2(3 * 0.229), b: r2(1 * 0.229) });

console.log("--- un periodo a cavallo del cambio ---");
// due giorni identici, uno per tariffa: la somma NON e' il totale per un
// prezzo solo, ed e' tutto il punto della modifica
const somma = c.mergeMoney([giu, lug]);
check("costo EV sommato coi due prezzi", r2(somma.costEv), r2(6 * 0.213 + 6 * 0.229));
check("diverso dal totale a prezzo unico", r2(somma.costEv) === r2(12 * 0.229), false);
check("netto sommato", r2(somma.netPv), r2(4 * 0.113 + 4 * 0.159));
check("scomposizione sommata", r2(somma.costByWb.wallbox01), r2(3 * 0.213 + 3 * 0.229));

const senzaSplit = c.dayMoney("20260615", { chargeKwh: 5, pvChargedKwh: 2, importKwh: 1, exportKwh: 1 });
check("un giorno senza scomposizione la annulla",
      c.mergeMoney([giu, senzaSplit]).costByWb, null);
check("lista vuota", c.mergeMoney([]), null);

console.log("--- righe usate, non solo numeri ---");
check("un giorno porta la riga con la data",
      giu.pricesImport, [{ from: "20260501", price: 0.213 }]);
check("un periodo le unisce in ordine",
      c.mergeMoney([giu, lug]).pricesImport,
      [{ from: "20260501", price: 0.213 }, { from: "20260701", price: 0.229 }]);
check("tariffa unica: una riga sola",
      c.mergeMoney([giu, giu]).pricesImport, [{ from: "20260501", price: 0.213 }]);

console.log("--- cache ---");
const c2 = ctxWith({ import: [{ from: "20260501", price: 0.30 }], export: [], currency: "€" });
check("listino diverso: chiave diversa",
      c.dayCacheKey("20260615") !== c2.dayCacheKey("20260615"), true);
check("stesso listino: chiave stabile",
      c.dayCacheKey("20260615"), ctxWith().dayCacheKey("20260615"));

console.log(ok ? "TUTTO OK" : "QUALCOSA NON TORNA");
