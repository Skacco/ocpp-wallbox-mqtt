// Esegue updatePeriodStats vera con un DOM finto: le scomposizioni per
// wallbox devono comparire anche in settimana/mese.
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
                    "lblEvGrid", "lblPvCharged",
                    "btnMoney", "btnMoneyShort", "btnMoneyLong",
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
                   "prezzoMedio", "setPriceStat", "setPriceStats",
                   "fmtEnergy", "fmtMoney", "applyUnits",
                   "ucfirst", "wbShort", "wbConfiguredCount", "wbIdentifyNeeded",
                   "wbBreakdownParts", "wbPvPctParts", "mergeKwhByWallbox",
                   "setStatWithSplit", "setChargedStat", "setPvStats",
                   "evGridByWb", "setEvGridStat", "schermoStretto",
                   "countByWallbox", "wbCountParts",
                   "updatePeriodStats"]) {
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
env.ctx.updatePeriodStats([giorno(10, 5, 8, 2), giorno(6, 4, 3, 1)]);
console.log("--- settimana/mese, tutti i giorni col dato FV ---");
check("EV Charged", env.nodes.statCharged.textContent, "25,00");
check("EV Charged per wallbox", splitOf(env.nodes.statCharged), ["Giardino 16,00", "Garage 9,00"]);
// 25 caricati meno 14 solari: 11 comprati. Giardino 16-11=5, Garage 9-3=6
check("EV from Grid", env.nodes.statEvGrid.textContent, "11,00");
check("EV from Grid per wallbox", splitOf(env.nodes.statEvGrid),
      ["Giardino 5,00", "Garage 6,00"]);
check("EV from Solar", env.nodes.statPvCharged.textContent, "14,00");
check("EV from Solar per wallbox", splitOf(env.nodes.statPvCharged), ["Giardino 11,00", "Garage 3,00"]);
check("Solar %", env.nodes.statPvChargedPct.textContent, "56%");
// due giorni, una ricarica per wallbox ciascuno
check("Sessions", env.nodes.statSessions.textContent, 4);
check("Sessions per wallbox", splitOf(env.nodes.statSessions),
      ["Giardino 2", "Garage 2"]);
check("PV % per wallbox", splitOf(env.nodes.statPvChargedPct), ["Giardino 69%", "Garage 33%"]);

// un giorno senza col 11: il FV perde la scomposizione, i kWh no
env = build();
const senza = giorno(6, 4, 3, 1);
senza.pvChargedByWb = null;
env.ctx.updatePeriodStats([giorno(10, 5, 8, 2), senza]);
console.log("--- un giorno senza dato FV per wallbox ---");
check("EV Total per wallbox resta", splitOf(env.nodes.statCharged), ["Giardino 16,00", "Garage 9,00"]);
check("PV Charged senza scomposizione", splitOf(env.nodes.statPvCharged), null);
check("PV % senza scomposizione", splitOf(env.nodes.statPvChargedPct), null);

// il caso vero che faceva sparire tutto: una settimana con un giorno di sosta.
// Un giorno senza ricariche ha scomposizione VUOTA, non assente.
env = build();
const sosta = { hasData: true, chargeKwh: 0, solarKwh: 18, importKwh: 4, exportKwh: 9,
                pvChargedKwh: 0, evMaxKw: 0, pvMaxKw: 5, sessionCount: 0,
                chargeByWb: {}, pvChargedByWb: {} };
env.ctx.updatePeriodStats([giorno(10, 5, 8, 2), sosta, giorno(6, 4, 3, 1)]);
console.log("--- settimana con un giorno senza ricariche ---");
check("EV Total per wallbox", splitOf(env.nodes.statCharged), ["Giardino 16,00", "Garage 9,00"]);
check("PV Charged per wallbox", splitOf(env.nodes.statPvCharged), ["Giardino 11,00", "Garage 3,00"]);
check("PV % per wallbox", splitOf(env.nodes.statPvChargedPct), ["Giardino 69%", "Garage 33%"]);

// ------------------------------------------------- modalita' denaro -------
// prezzi: acquisto 0.30, vendita 0.10
env = build();
vm.runInContext("moneyMode = true;", env.ctx);
env.ctx.updatePeriodStats([conSoldi(giorno(10, 5, 8, 2)), conSoldi(giorno(6, 4, 3, 1))]);
console.log("--- in denaro ---");
// caricato 25 kWh, di cui 14 solari -> 11 kWh pagati a 0.30 = 3.30
check("EV Cost = quanto e' costato", env.nodes.statEvGrid.textContent, "3,30€");
// Giardino: 16 caricati - 11 solari = 5 a 0.30 = 1.50; Garage: 9 - 3 = 6 -> 1.80
check("costo per wallbox", splitOf(env.nodes.statEvGrid), ["Giardino 1,50€", "Garage 1,80€"]);
// FV caricato 14 kWh non comprati a 0.30 = 4.20
check("Solar Saved = risparmio lordo", env.nodes.statPvCharged.textContent, "4,20€");
// 14 kWh x (0,30 - 0,10)
check("Solar Net", env.nodes.statSolarNet.textContent, "2,80€");
check("Solar Net per wallbox", splitOf(env.nodes.statSolarNet),
      ["Giardino 2,20€", "Garage 0,60€"]);
check("risparmio per wallbox", splitOf(env.nodes.statPvCharged), ["Giardino 3,30€", "Garage 0,90€"]);
// import 6 kWh a 0.30, export 10 kWh a 0.10
check("Grid Import al prezzo di acquisto", env.nodes.statGridImport.textContent, "1,80€");
check("Grid Export al prezzo di vendita", env.nodes.statGridExport.textContent, "1,00€");
// la percentuale resta una percentuale
check("PV % non diventa denaro", env.nodes.statPvChargedPct.textContent, "56%");

// senza scomposizione del FV il costo per wallbox non e' calcolabile
env = build();
vm.runInContext("moneyMode = true;", env.ctx);
const senzaPv = giorno(6, 4, 3, 1);
senzaPv.pvChargedByWb = null;
env.ctx.updatePeriodStats([conSoldi(giorno(10, 5, 8, 2)), conSoldi(senzaPv)]);
check("niente FV per wallbox: niente costo per wallbox",
      splitOf(env.nodes.statEvGrid), null);

// tutto solare: costo zero, non negativo
env = build();
vm.runInContext("moneyMode = true;", env.ctx);
env.ctx.updatePeriodStats([conSoldi(giorno(5, 5, 5, 5))]);
check("caricato tutto in solare: costo zero", env.nodes.statEvGrid.textContent, "0,00€");

// --------------------------------------------- netto, etichette, unita' ---
const netOf = (node) => {
  const n = node.parentElement.children.find(c => c.className === "netLine");
  return n ? n.textContent : null;
};
const ordine = (node) => node.parentElement.children.map(c => c.className || c.id);

env = build();
vm.runInContext("moneyMode = true;", env.ctx);
env.ctx.applyUnits();
env.ctx.updatePeriodStats([conSoldi(giorno(10, 5, 8, 2)), conSoldi(giorno(6, 4, 3, 1))]);
console.log("--- netto ed etichette ---");
// 14 kWh solari x (0.30 - 0.10) = 2.80
check("etichette in denaro",
      [env.nodes.lblEvGrid.textContent, env.nodes.lblPvCharged.textContent],
      ["EV Cost", "Solar Saved"]);
check("unita' accanto all'icona vuota", env.nodes.uEvGrid.textContent, "");
// su schermo largo l'unita' la scrive il CSS da questo attributo: in denaro
// la regola resta spenta, perche' il simbolo e' gia' attaccato al valore
check("in denaro niente unita' sul valore",
      ["statEvGrid", "statGridImport", "statPvCharged"].map(
        (id) => env.nodes[id].parentElement.classes.has("unita")),
      [false, false, false]);
// il simbolo sta nella scritta corta: quella lunga dice gia' di che si tratta
check("pulsante col simbolo", env.nodes.btnMoneyShort.textContent, "€");
check("e su desktop dice cosa cambia", env.nodes.btnMoneyLong.textContent,
      "Valori in €");

// tornando in kWh deve sparire tutto
vm.runInContext("moneyMode = false;", env.ctx);
env.ctx.applyUnits();
env.ctx.updatePeriodStats([giorno(10, 5, 8, 2), giorno(6, 4, 3, 1)]);
console.log("--- ritorno ai kWh ---");
check("etichette ripristinate",
      [env.nodes.lblEvGrid.textContent, env.nodes.lblPvCharged.textContent],
      ["EV Grid", "EV Solar"]);
check("unita' ripristinata", env.nodes.uEvGrid.textContent, "kWh");
// la proprieta' sta sulla casella, cosi' la ereditano anche le righe per
// wallbox: il CSS la scrive dopo il valore e dopo ciascuna di quelle
check("in kWh l'unita' va anche sul valore",
      ["statEvGrid", "statGridImport", "statPvCharged", "statCharged",
       "statSolar", "statEv", "statPvMax"].map(
        (id) => env.nodes[id].parentElement.classes.has("unita")
             && env.nodes[id].parentElement.style.props["--unita"]),
      ['"kWh"', '"kWh"', '"kWh"', '"kWh"', '"kWh"', '"kW"', '"kW"']);
check("sessioni e percentuale non hanno unita'",
      ["statSessions", "statPvChargedPct"].map(
        (id) => env.nodes[id].parentElement.classes.has("unita")),
      [false, false]);
check("valore senza simbolo", env.nodes.statPvCharged.textContent, "14,00");

// ------------------------------------------- colonne della modalita' € ----
// listino con due tariffe, per vedere un periodo a cavallo
env = build();
env.ctx.window.OCPP_PRICES = {
  import: [{ from: "20260501", price: 0.213 }, { from: "20260701", price: 0.229 }],
  export: [{ from: "20260501", price: 0.10 }],
  currency: "€",
};
vm.runInContext("moneyMode = true;", env.ctx);
env.ctx.applyUnits();
env.ctx.updatePeriodStats([
  conSoldi(giorno(10, 5, 8, 2), "20260615"),
  conSoldi(giorno(6, 4, 3, 1), "20260715"),
]);

const visibile = (id) => env.nodes[id].parentElement.style.display !== "none";

console.log("--- colonne in denaro ---");
// due tariffe: la prima nel valore, la seconda sotto, entrambe con la data
// in barra un valore solo: la media del periodo. Qui i due giorni prelevano
// gli stessi kWh, quindi la media pesata cade a meta' fra 0,213 e 0,229
check("in barra la media del periodo", env.nodes.statPriceImport.textContent, "0,221€");
check("niente elenco in barra", splitOf(env.nodes.statPriceImport), null);
check("le tariffe stanno nella spiegazione",
      env.nodes.statPriceImport.parentElement.dataset.tipList,
      "01/05/2026 0,213€" + String.fromCharCode(10) + "01/07/2026 0,229€");
// il verde e' riservato ai guadagni: un elenco di tariffe non lo e'
check("le tariffe non passano per la riga verde",
      env.nodes.statPriceImport.parentElement.dataset.tipNet, "");
check("una tariffa sola: il suo prezzo", env.nodes.statPriceExport.textContent, "0,100€");
check("una tariffa sola: niente elenco da spiegare",
      env.nodes.statPriceExport.parentElement.dataset.tipList, "");
check("unita' senza simbolo doppio", env.nodes.uPriceImport.textContent, "/kWh");
check("colonne prezzi visibili", [visibile("statPriceImport"), visibile("statPriceExport")], [true, true]);
check("le voci di sola energia spariscono",
      ["statCharged", "statSolar", "statPvChargedPct",
       "statSessions", "statEv", "statPvMax"].map(visibile),
      [false, false, false, false, false, false]);
check("i soldi restano",
      ["statEvGrid", "statPvCharged", "statGridImport", "statGridExport"].map(visibile),
      [true, true, true, true]);
check("e il netto compare", visibile("statSolarNet"), true);

// in un solo giorno c'e' una tariffa sola
env.ctx.updatePeriodStats([conSoldi(giorno(10, 5, 8, 2), "20260615")]);
check("un giorno solo: una tariffa", env.nodes.statPriceImport.textContent, "0,213€");
check("un giorno solo: niente elenco", splitOf(env.nodes.statPriceImport), null);

// La media e' pesata sull'energia, non sui giorni: un giorno da 1 kWh alla
// vecchia tariffa non vale quanto uno da 9 kWh a quella nuova.
const giornoPesato = (ymd, imp) => conSoldi(
  { hasData: true, chargeKwh: 0, solarKwh: 0, importKwh: imp, exportKwh: 0,
    pvChargedKwh: 0, evMaxKw: 0, pvMaxKw: 0, sessionCount: 0,
    chargeByWb: {}, pvChargedByWb: {} }, ymd);

env.ctx.updatePeriodStats([giornoPesato("20260615", 1), giornoPesato("20260715", 9)]);
check("la media pesa l'energia, non i giorni",
      env.nodes.statPriceImport.textContent, "0,227€");

// tornando ai kWh si riprende tutto
vm.runInContext("moneyMode = false;", env.ctx);
env.ctx.applyUnits();
console.log("--- ritorno ai kWh ---");
check("colonne prezzi e netto nascosti",
      ["statPriceImport", "statPriceExport", "statSolarNet"].map(visibile),
      [false, false, false]);
check("le altre tornano",
      ["statSessions", "statEv", "statPvChargedPct", "statPvMax", "statSolar"].map(visibile),
      [true, true, true, true, true]);

// ---------------------------------------------- spiegazioni e colori ------
env = build();
env.ctx.window.OCPP_PRICES = {
  import: [{ from: "19700101", price: 0.30 }],
  export: [{ from: "19700101", price: 0.10 }],
  currency: "€",
};
vm.runInContext("moneyMode = true;", env.ctx);
env.ctx.applyUnits();
env.ctx.updatePeriodStats([conSoldi(giorno(10, 5, 8, 2)), conSoldi(giorno(6, 4, 3, 1))]);

console.log("--- l'altra faccia del valore ---");
const faccia = (id) => [env.nodes[id].parentElement.dataset.tipValue,
                        env.nodes[id].parentElement.dataset.tipValueClass];
// in denaro: quanta energia c'e' dietro, in celeste
check("Solar Saved mostra i kWh", faccia("statPvCharged"),
      ["In energia: 14,00 kWh", "tipKwh"]);
check("Import mostra i kWh", faccia("statGridImport"),
      ["In energia: 6,00 kWh", "tipKwh"]);
check("Export mostra i kWh", faccia("statGridExport"),
      ["In energia: 10,00 kWh", "tipKwh"]);

vm.runInContext("moneyMode = false;", env.ctx);
env.ctx.applyStatTips();
// in kWh: quanto fanno in denaro, col colore del loro verso
check("Solar Saved diventa il risparmio, in verde", faccia("statPvCharged"),
      ["Risparmio: 4,20€", "tipGain"]);
check("Import diventa la spesa, in ambra", faccia("statGridImport"),
      ["Costo: 1,80€", "tipCost"]);
check("Export diventa l'incasso, in verde", faccia("statGridExport"),
      ["Guadagno: 1,00€", "tipGain"]);
check("EV from Grid diventa il costo, in ambra", faccia("statEvGrid"),
      ["Costo: 3,30€", "tipCost"]);
// stesso verde, parole diverse: l'export e' un incasso, il solare in auto
// e' un risparmio
check("il verde non basta a dire che soldi sono",
      [faccia("statPvCharged")[0].split(":")[0],
       faccia("statGridExport")[0].split(":")[0]],
      ["Risparmio", "Guadagno"]);
check("le caselle di sola energia non hanno un'altra faccia",
      [faccia("statCharged")[0], faccia("statSolar")[0], faccia("statSessions")[0]],
      ["", "", ""]);
vm.runInContext("moneyMode = true;", env.ctx);
env.ctx.applyStatTips();

console.log("--- spiegazione della prima casella ---");
// la casella mostra 3,30 EUR, ma il tooltip deve dire di quanto fa parte
// e' una riga in kWh: celeste in tutte e due le modalita'. In denaro fa
// anche da riga dell'altra faccia, e quella non si ripete
// quanto ne venga dalla rete e' il numero in barra: non si ripete
const FRASE = "Caricato in totale: 25,00 kWh";
check("in denaro: la frase, e i kWh della casella",
      [env.nodes.statEvGrid.parentElement.dataset.tipKwh,
       env.nodes.statEvGrid.parentElement.dataset.tipValue],
      [FRASE, "In energia: 11,00 kWh"]);
check("in kWh: la stessa frase, sotto al valore in denaro",
      (() => {
        vm.runInContext("moneyMode = false;", env.ctx);
        env.ctx.applyStatTips();
        const h = env.nodes.statEvGrid.parentElement;
        const r = [h.dataset.tipKwh, h.dataset.tipValue, h.dataset.tipList];
        vm.runInContext("moneyMode = true;", env.ctx);
        env.ctx.applyStatTips();
        return r;
      })(),
      [FRASE, "Costo: 3,30€", ""]);

console.log("--- su schermo largo niente ripetizioni ---");
// quota solare e netto hanno una casella ciascuno: il tooltip non li ripete
check("niente netto nella spiegazione",
      env.nodes.statPvCharged.parentElement.dataset.tipNet, "");
check("niente quota solare nella spiegazione",
      env.nodes.statPvCharged.parentElement.dataset.tipList, "");

console.log("--- nel tooltip prima il valore, poi la spiegazione ---");
check("l'ordine delle righe",
      env.nodes.statGridImport.parentElement.title,
      "In energia: 6,00 kWh" + String.fromCharCode(10) +
      "Costo dell'energia prelevata, al prezzo d'acquisto " +
      "(energia, oneri, accise e IVA; escluse quota fissa e potenza).");

console.log("--- colori ---");
check("verde su Solar Saved, Solar Net e Export",
      ["statPvCharged", "statSolarNet", "statGridExport"].map(
        (id) => env.nodes[id].parentElement.classes.has("gain")),
      [true, true, true]);
check("ambra su EV Cost e Import",
      ["statEvGrid", "statGridImport"].map(
        (id) => env.nodes[id].parentElement.classes.has("cost")),
      [true, true]);
check("niente verde sulle spese",
      ["statEvGrid", "statGridImport"].map(
        (id) => env.nodes[id].parentElement.classes.has("gain")),
      [false, false]);
check("i prezzi restano neutri: non sono importi",
      ["statPriceImport", "statPriceExport"].map(
        (id) => env.nodes[id].parentElement.classes.has("cost")
             || env.nodes[id].parentElement.classes.has("gain")),
      [false, false]);

vm.runInContext("moneyMode = false;", env.ctx);
env.ctx.applyUnits();
check("in kWh niente verde",
      ["statPvCharged", "statGridExport"].map(
        (id) => env.nodes[id].parentElement.classes.has("gain")),
      [false, false]);
check("in kWh niente ambra",
      ["statEvGrid", "statGridImport"].map(
        (id) => env.nodes[id].parentElement.classes.has("cost")),
      [false, false]);
// in barra il celeste segna le energie: non lo prendono conteggi,
// percentuali e potenze, che non si sommano con loro
check("in kWh il celeste sulle sei energie",
      ["statEvGrid", "statGridImport", "statPvCharged", "statGridExport",
       "statCharged", "statSolar"].map(
        (id) => env.nodes[id].parentElement.classes.has("kwh")),
      [true, true, true, true, true, true]);
check("niente celeste su conteggio, percentuale e potenze",
      ["statSessions", "statPvChargedPct", "statEv", "statPvMax"].map(
        (id) => env.nodes[id].parentElement.classes.has("kwh")),
      [false, false, false, false]);

vm.runInContext("moneyMode = true;", env.ctx);
env.ctx.applyUnits();
check("in denaro il celeste se ne va",
      ["statEvGrid", "statPvCharged", "statGridImport", "statGridExport"].map(
        (id) => env.nodes[id].parentElement.classes.has("kwh")),
      [false, false, false, false]);
vm.runInContext("moneyMode = false;", env.ctx);
env.ctx.applyUnits();

// ------------------------------------------------- lo stesso, su mobile ---
// Li' quota solare e netto non hanno una casella: l'unico posto dove leggerli
// e' la spiegazione.
console.log("--- su mobile le spiegazioni dicono di piu' ---");
env = build();
env.ctx.window.matchMedia = () => ({ matches: true });
vm.runInContext("moneyMode = true;", env.ctx);
env.ctx.applyUnits();
env.ctx.updatePeriodStats([conSoldi(giorno(10, 5, 8, 2)), conSoldi(giorno(6, 4, 3, 1))]);

check("la quota solare entra nella spiegazione",
      env.nodes.statPvCharged.parentElement.dataset.tipList, "Quota solare: 56%");
// il numero sta coi valori, il perche' in coda alla spiegazione
check("e il netto pure, in verde",
      env.nodes.statPvCharged.parentElement.dataset.tipNet, "Netto: 2,80€");
check("il perche' resta nella frase, in corpo piccolo",
      /Il netto toglie il mancato incasso dell'export\./.test(
        env.nodes.statPvCharged.parentElement.dataset.tipMain), true);

vm.runInContext("moneyMode = false;", env.ctx);
env.ctx.applyUnits();
check("in kWh resta la sola quota solare",
      [env.nodes.statPvCharged.parentElement.dataset.tipList,
       env.nodes.statPvCharged.parentElement.dataset.tipNet],
      ["Quota solare: 56%", ""]);

// ------------------------------------------------- spiegazioni per modo ---
env = build();
const tip = (id) => env.nodes[id].parentElement.title;

vm.runInContext("moneyMode = false;", env.ctx);
env.ctx.applyUnits();
console.log("--- spiegazioni in kWh ---");
check("EV from Grid parla di energia comprata",
      tip("statEvGrid"),
      "Energia comprata dalla rete per caricare: il caricato meno la quota solare.");
check("EV Charged parla del totale",
      tip("statCharged"), "Energia totale caricata nelle auto, solare compreso.");
check("EV from Solar parla di solare",
      tip("statPvCharged"), "Energia solare finita nelle auto.");
check("Import", tip("statGridImport"), "Energia prelevata dalla rete.");
check("PV Produced", tip("statSolar"), "Energia prodotta dal fotovoltaico.");
check("nessuna parla di euro",
      ["statEvGrid", "statCharged", "statPvCharged", "statGridImport", "statGridExport"]
        .every(id => !/prezzo|costo|incasso|spesa/i.test(tip(id))), true);

vm.runInContext("moneyMode = true;", env.ctx);
env.ctx.applyUnits();
console.log("--- spiegazioni in euro ---");
check("EV Cost parla di costo",
      tip("statEvGrid"),
      "Costo della ricarica: la sola parte presa dalla rete, al prezzo d'acquisto. Il solare non si paga.");
check("Solar Saved parla di spesa evitata",
      tip("statPvCharged"),
      "Spesa evitata: quanto avresti pagato comprando dalla rete l'energia solare finita nelle auto.");
check("Solar Net parla di risparmio netto",
      /netto/i.test(tip("statSolarNet")), true);
check("Export parla di incasso",
      tip("statGridExport"), "Incasso stimato per l'energia immessa, al prezzo di vendita.");
check("nessuna dice 'kWh:' o '€:'",
      ["statEvGrid", "statPvCharged", "statGridImport", "statGridExport"]
        .every(id => !/kWh:|€:/.test(tip(id))), true);
check("Price Import distingue acquisto",
      /acquisto/.test(tip("statPriceImport")) && /vendita/.test(tip("statPriceExport")), true);


// ----------------------------------------- cambio valuta senza ricaricare ---
console.log("--- il tasto valuta ridisegna solo le caselle ---");
env = build();
vm.runInContext("moneyMode = false;", env.ctx);
env.ctx.applyUnits();
env.ctx.updatePeriodStats([conSoldi(giorno(10, 5, 8, 2)), conSoldi(giorno(6, 4, 3, 1))]);

check("in kWh la prima casella e' energia", env.nodes.statEvGrid.textContent, "11,00");

const ridisegna = vm.runInContext("lastStats", env.ctx);
check("il periodo lascia il modo per ridisegnarsi", typeof ridisegna, "function");

// quello che fa il tasto: cambia modo, aggiorna le unita', ridisegna le caselle
vm.runInContext("moneyMode = true;", env.ctx);
env.ctx.applyUnits();
ridisegna();
check("le caselle passano agli euro senza rileggere i dati",
      env.nodes.statEvGrid.textContent, "3,30€");
check("e il netto compare nella sua casella",
      env.nodes.statSolarNet.textContent, "2,80€");

// il tasto non deve piu' passare dal caricamento: sarebbe un ridisegno inutile
const handler = src.slice(src.indexOf('getElementById("btnMoney").onclick'));
check("il tasto non ricarica la vista quando puo' ridisegnare",
      /if \(lastStats\) lastStats\(\);/.test(handler.slice(0, 260)), true);

// Nel DOM l'ordine lo decide il file, non il banco: si guarda la pagina.
console.log("--- ordine nel DOM ---");
const pagina = fs.readFileSync(
  path.join(WWW, "index.html"), "utf8");
// L'ordine della vista in kWh e' quello del file: in denaro bastano le
// caselle che spariscono e quelle che compaiono, senza spostare niente.
const ordineDom = ["statEvGrid", "statGridImport", "statPvCharged", "statGridExport",
                   "statCharged", "statSolar",
                   "statPvChargedPct", "statSessions", "statEv", "statPvMax",
                   "statPriceImport", "statPriceExport", "statSolarNet"];
const posizioni = ordineDom.map(id => pagina.indexOf('id="' + id + '"'));
check("tutte le caselle ci sono", posizioni.every(p => p > 0), true);
check("e stanno nell'ordine giusto",
      posizioni.every((p, i) => i === 0 || p > posizioni[i - 1]), true);

console.log(ok ? "TUTTO OK" : "QUALCOSA NON TORNA");
