// Vista anno: i mesi passano da mergeTotals, non sono giorni. Le
// scomposizioni per wallbox devono sopravvivere anche a quel passaggio.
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

function el(id) {
  const node = {
    id, textContent: "", title: "", children: [], dataset: {},
    // style con setProperty: il codice ci scrive le proprieta' custom
    style: { props: {}, setProperty(k, v) { this.props[k] = v; } },
    classes: new Set(),
    classList: {
      toggle(c, on) { on ? node.classes.add(c) : node.classes.delete(c); },
      add(c) { node.classes.add(c); },
      remove(c) { node.classes.delete(c); },
    },
    parentElement: null,
    querySelector(sel) { return this.children.find(c => "." + c.className === sel) || null; },
    insertAdjacentElement(pos, e) {
      const p = this.parentElement;
      const gia = p.children.indexOf(e);     // nel DOM vero inserire sposta
      if (gia >= 0) p.children.splice(gia, 1);
      p.children.splice(p.children.indexOf(this) + 1, 0, e);
      e.parentElement = p;
    },
    appendChild(e) { this.children.push(e); return e; },
    remove() {
      const p = this.parentElement;
      if (p) p.children = p.children.filter(c => c !== this);
    },
  };
  return node;
}

function build() {
  const nodes = {};
  for (const id of ["historyError", "statEv", "statEvGrid", "statCharged",
                    "statPvCharged", "statSolarNet",
                    "statPvChargedPct", "statSessions", "statPvMax", "statSolar",
                    "statGridImport", "statGridExport",
                    "uEvGrid", "uPvCharged", "uGridExport", "uGridImport",
                    "lblEvGrid", "lblPvCharged", "btnMoney",
                    "statPriceImport", "statPriceExport",
                    "uPriceImport", "uPriceExport"]) {
    const host = el(id + "Host");
    const v = el(id);
    v.parentElement = host;
    host.children.push(v);
    nodes[id] = v;
  }
  const ctx = {
    console, Intl,
    window: {
      OCPP_WALLBOX_NAMES: { wallbox01: "giardino", wallbox02: "garage" },
      OCPP_PRICES: {
        import: [{ from: "19700101", price: 0.30 }],
        export: [{ from: "19700101", price: 0.10 }],
        currency: "€",
      },
      OCPP_GRID_FACTORS: {},
    },
    document: {
      getElementById: (id) => nodes[id] || el(id),
      createElement: () => el("nuovo"),
      querySelectorAll: () => [],
      body: { appendChild() {} },
      addEventListener() {},
    },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  // locale forzato: il banco non deve dipendere dalla lingua della macchina
  vm.runInContext(
    'Number.prototype.toLocaleString = function(l, o){ return Intl.NumberFormat("it-IT", o).format(this); };',
    ctx);
  vm.runInContext("let moneyMode = false; let lastMoney = null; let lastStats = null;" +
                  " let lastEnergia = { charge: 0, daRete: 0, pv: 0, imp: 0, exp: 0, pct: 0 };", ctx);
  for (const f of ["priceTables", "priceAt", "dayMoney", "mergeMoney", "gridFactors",
                   "fmtNum", "fmtYmd", "fmtPrice", "priceRowAt",
                   "prezzoMedio", "setPriceStat", "setPriceStats", "splitProporzionale",
                   "fmtEnergy", "fmtMoney", "applyUnits",
                   "ucfirst", "wbShort", "wbConfiguredCount", "wbIdentifyNeeded",
                   "wbBreakdownParts", "wbPvPctParts", "mergeKwhByWallbox",
                   "setStatWithSplit", "setChargedStat", "setPvStats",
                   "evGridByWb", "setEvGridStat", "schermoStretto",
                   "countByWallbox", "wbCountParts",
                   "updatePeriodStats", "mergeTotals"]) {
    vm.runInContext(grab(f), ctx);
  }
  const a = src.indexOf("const ALTRA_FACCIA = {");
  vm.runInContext(src.slice(a, src.indexOf("};", a) + 2), ctx);

  const i = src.indexOf("const STAT_TIPS = {");
  const fine = src.indexOf(String.fromCharCode(10) + "};", i) + 3;
  vm.runInContext(src.slice(i, fine), ctx);
  vm.runInContext(grab("applyStatTips"), ctx);

  CTX = ctx;
  return { ctx, nodes };
}

const splitOf = (node) => {
  const s = node.parentElement.children.find(c => c.className === "wbSplit");
  return s ? s.children.map(c => c.textContent) : null;
};

let ok = true;
const check = (name, got, want) => {
  const good = JSON.stringify(got) === JSON.stringify(want);
  ok = ok && good;
  console.log(`${good ? "ok " : "NO "} ${name.padEnd(46)} -> ${JSON.stringify(got)}`);
};

// due giorni, entrambi con col 11. "money" lo calcola la funzione vera, col
// listino del giorno: e' quello che fa computeDailyTotals.
let CTX = null;
const conSoldi = (g, ymd = "20260615") => {
  g.money = CTX.dayMoney(ymd, g);
  return g;
};
const giorno = (ev1, ev2, pv1, pv2) => ({
  hasData: true, chargeKwh: ev1 + ev2, solarKwh: 20, importKwh: 3, exportKwh: 5,
  pvChargedKwh: pv1 + pv2, evMaxKw: 7, pvMaxKw: 5, sessionCount: 2,
  chargeByWb: { wallbox01: ev1, wallbox02: ev2 },
  pvChargedByWb: { wallbox01: pv1, wallbox02: pv2 },
  sessionsByWb: { wallbox01: 1, wallbox02: 1 },
});

let env = build();

// Un giorno "vecchio": le sessioni non registrano il solare per wallbox, il
// totale del giorno c'e' lo stesso. Prima bastava uno di questi a cancellare
// la scomposizione dell'intero anno.
const giornoVecchio = (ev1, ev2, pv) => {
  const g = {
    hasData: true, chargeKwh: ev1 + ev2, solarKwh: 20, importKwh: 3, exportKwh: 5,
    pvChargedKwh: pv, evMaxKw: 7, pvMaxKw: 5, sessionCount: 2,
    chargeByWb: { wallbox01: ev1, wallbox02: ev2 },
  };
  g.pvChargedByWb = CTX.splitProporzionale(g.chargeByWb, pv);
  return conSoldi(g);
};

const meseDi = (giorni) => CTX.mergeTotals(giorni);
const vuoto = () => CTX.mergeTotals([]);

const annoDi = (primiMesi) => {
  const mesi = primiMesi.slice();
  while (mesi.length < 12) mesi.push(vuoto());
  return mesi;
};

function anno(mesiPieni, modo) {
  const e = build();
  vm.runInContext(`moneyMode = ${modo === "euro"};`, e.ctx);
  e.ctx.applyUnits();
  e.ctx.updatePeriodStats(annoDi(mesiPieni(e)));
  return e;
}

// --------------------------------------------------- tutti i giorni buoni ---
let CTX_ = null;
build();   // CTX serve prima di costruire i mesi
const mesiBuoni = () => [
  meseDi([conSoldi(giorno(10, 5, 8, 2)), conSoldi(giorno(6, 4, 3, 1))]),
  meseDi([conSoldi(giorno(4, 2, 2, 1))]),
  meseDi([conSoldi(giorno(2, 1, 1, 0))]),
];

console.log("--- anno, in kWh ---");
env = anno(mesiBuoni, "kwh");
check("EV Total dell'anno", env.nodes.statCharged.textContent, "34,00");
check("EV Total per wallbox", splitOf(env.nodes.statCharged),
      ["Giardino 22,00", "Garage 12,00"]);
check("PV Charged dell'anno", env.nodes.statPvCharged.textContent, "18,00");
check("PV Charged per wallbox", splitOf(env.nodes.statPvCharged),
      ["Giardino 14,00", "Garage 4,00"]);

console.log("--- anno, in euro ---");
env = anno(mesiBuoni, "euro");
check("EV Total ha la scomposizione", (splitOf(env.nodes.statCharged) || []).length, 2);
check("PV Saved ha la scomposizione", (splitOf(env.nodes.statPvCharged) || []).length, 2);

// ------------------------------------- un mese contiene un giorno vecchio ---
const mesiMisti = () => [
  meseDi([conSoldi(giorno(10, 5, 8, 2)), giornoVecchio(6, 4, 4)]),
  meseDi([conSoldi(giorno(4, 2, 2, 1))]),
];

console.log("--- anno con un giorno senza il dato per wallbox ---");
env = anno(mesiMisti, "kwh");
check("EV Total non perde la scomposizione", splitOf(env.nodes.statCharged),
      ["Giardino 20,00", "Garage 11,00"]);
// il giorno vecchio: 4 kWh di solare divisi 6/4 -> 2,40 e 1,60
check("PV Charged tiene la scomposizione, col giorno stimato dentro",
      splitOf(env.nodes.statPvCharged), ["Giardino 12,40", "Garage 4,60"]);

env = anno(mesiMisti, "euro");
check("in euro EV Total resta scomposto", (splitOf(env.nodes.statCharged) || []).length, 2);
check("in euro PV Saved resta scomposto", (splitOf(env.nodes.statPvCharged) || []).length, 2);

// --------------------------------------------------- la stima in se' -------
console.log("--- ripartizione proporzionale ---");
check("divide in proporzione ai kWh caricati",
      CTX.splitProporzionale({ a: 3, b: 1 }, 8), { a: 6, b: 2 });
check("senza ricariche non inventa niente",
      CTX.splitProporzionale({}, 8), {});
check("senza solare restano zeri",
      CTX.splitProporzionale({ a: 3, b: 1 }, 0), { a: 0, b: 0 });

// Il banco costruisce i giorni a mano: questi due controlli tengono legata la
// lettura vera dei file, che il banco non puo' eseguire (vuole fetch).
console.log("--- la lettura del giorno fa la stessa cosa ---");
const letturaGiorno = grab("computeDailyTotals");
check("il giorno senza col 11 stima invece di lasciare un buco",
      /pvReale \|\| splitProporzionale\(chargeByWb, pvChargedKwh\)/.test(letturaGiorno), true);

console.log(ok ? "TUTTO OK" : "QUALCOSA NON TORNA");
