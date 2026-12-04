// Il grafico a periodo in denaro: esegue drawBarChart vera con un Chart finto,
// e controlla serie, tooltip, asse e ridisegno al cambio valuta.
const fs = require("fs");
const vm = require("vm");

// Percorso dei file da provare: ricavato da dove sta questo banco, cosi' la
// cartella si puo' spostare o clonare altrove senza toccare niente.
const path = require("path");
const WWW = path.join(__dirname, "..", "ocpp_wallbox_mqtt", "rootfs", "var", "www");

const P = process.env.SCRIPT_JS ||
  path.join(WWW, "history.js");
const src = fs.readFileSync(P, "utf8");

let ok = true;
const check = (name, got, want) => {
  const good = JSON.stringify(got) === JSON.stringify(want);
  ok = ok && good;
  console.log(`${good ? "ok " : "NO "} ${name.padEnd(50)} -> ${JSON.stringify(got)}`);
};

function grab(name) {
  const i = src.indexOf(`function ${name}(`);
  if (i < 0) throw new Error("manca " + name);
  let depth = 0, started = false;
  for (let k = i; k < src.length; k++) {
    if (src[k] === "{") { depth++; started = true; }
    else if (src[k] === "}") { depth--; if (started && depth === 0) return src.slice(i, k + 1); }
  }
  throw new Error("fine non trovata per " + name);
}

// --- il banco ---------------------------------------------------------------
const creati = [];

function build() {
  creati.length = 0;

  class ChartFinto {
    constructor(ctx, config) {
      this.config = config;
      this.data = config.data;
      this.options = config.options;
      creati.push(this);
    }
    destroy() {}
    update() {}
    resize() {}
  }
  ChartFinto.defaults = { plugins: { legend: { labels: { generateLabels: () => [] } } } };

  const ctx = {
    console, Intl,
    Chart: ChartFinto,
    setTimeout: () => {},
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
      getElementById: () => ({ getContext: () => ({}) }),
    },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(
    'Number.prototype.toLocaleString = function(l, o){ return Intl.NumberFormat("it-IT", o).format(this); };',
    ctx);

  vm.runInContext("let moneyMode = false; let historyChart = null;" +
                  ' let wbFilter = "both"; let chartTypeMode = "bars";' +
                  " let lastChart = null;", ctx);
  vm.runInContext('const WB_COLORS   = ["#a3e635", "#a855f7"];', ctx);
  vm.runInContext('const WB_BAR_FILL = ["rgba(163,230,53,0.75)", "rgba(168,85,247,0.75)"];', ctx);

  for (const f of ["priceTables", "priceRowAt", "priceAt", "dayMoney", "gridFactors",
                   "fmtNum", "fmtMoney", "fmtPrice", "fmtSerie",
                   "ucfirst", "wbShort", "wbConfiguredCount", "wbIdentifyNeeded",
                   "barValue", "serieUnit", "serieLabel", "solarLabel",
                   "wallboxesInTotals", "evBarDatasets",
                   "applyChartTypeMode", "drawBarChart"]) {
    vm.runInContext(grab(f), ctx);
  }
  return ctx;
}

let CTX = build();

// un giorno vero, coi soldi calcolati dalla funzione vera (0,30 / 0,10)
const giorno = (ev1, ev2, pv, imp, exp) => {
  const g = {
    hasData: true, chargeKwh: ev1 + ev2, solarKwh: 20, importKwh: imp, exportKwh: exp,
    pvChargedKwh: pv, evMaxKw: 7, pvMaxKw: 5, sessionCount: 2,
    chargeByWb: { wallbox01: ev1, wallbox02: ev2 },
    pvChargedByWb: { wallbox01: pv * ev1 / (ev1 + ev2), wallbox02: pv * ev2 / (ev1 + ev2) },
  };
  g.money = CTX.dayMoney("20260615", g);
  return g;
};

const totals = [giorno(10, 5, 6, 4, 8), giorno(6, 4, 4, 2, 3)];
const serie = (c, label) => c.data.datasets.find(d => d.label === label);
const etichette = (c) => c.data.datasets.filter(d => !d.label.startsWith("_trend_")).map(d => d.label);

// --- in kWh -----------------------------------------------------------------
console.log("--- barre in kWh ---");
CTX.drawBarChart(["lun", "mar"], totals, "Settimana");
let c = creati[creati.length - 1];

check("le serie hanno il nome di sempre", etichette(c),
      ["Giardino (kWh)", "Garage (kWh)", "Solar (kWh)", "Grid Export (kWh)", "Grid Import (kWh)"]);
check("EV per wallbox in kWh", serie(c, "Giardino (kWh)").data, [10, 6]);
check("Solar e' la produzione", serie(c, "Solar (kWh)").data, [20, 20]);
check("Grid Import in kWh", serie(c, "Grid Import (kWh)").data, [4, 2]);

// --- in euro ----------------------------------------------------------------
console.log("--- barre in euro ---");
vm.runInContext("moneyMode = true;", CTX);
CTX.drawBarChart(["lun", "mar"], totals, "Settimana");
c = creati[creati.length - 1];

check("le serie passano agli euro, e Solar diventa PV Saved", etichette(c),
      ["Giardino (€)", "Garage (€)", "PV Saved (€)", "Grid Export (€)", "Grid Import (€)"]);
// giardino giorno 1: 10 kWh caricati, 4 di solare -> 6 x 0,30 = 1,80
check("EV per wallbox e' il costo", serie(c, "Giardino (€)").data, [1.8, 1.08]);
// PV Saved: 6 e 4 kWh solari al prezzo d'acquisto
check("PV Saved al posto della produzione", serie(c, "PV Saved (€)").data, [1.8, 1.2]);
check("Grid Import e' la spesa", serie(c, "Grid Import (€)").data, [1.2, 0.6]);
check("Grid Export e' l'incasso", serie(c, "Grid Export (€)").data, [0.8, 0.3]);

console.log("--- le linee di trend seguono ---");
const trend = (c, nome) => c.data.datasets.find(d => d.label === nome);
check("trend solar: stesso nome e stessi dati della barra",
      [trend(c, "_trend_solar").displayLabel, trend(c, "_trend_solar").data],
      ["PV Saved (€)", [1.8, 1.2]]);

// --- tooltip e asse ---------------------------------------------------------
console.log("--- tooltip e asse ---");
const cb = c.options.plugins.tooltip.callbacks;
const ds = serie(c, "Giardino (€)");
check("il tooltip parla in euro",
      cb.afterLabel({ dataset: ds, dataIndex: 0, parsed: { y: 1.8 } }), ["Total: 1,80€"]);

const dsSolar = serie(c, "PV Saved (€)");
check("in euro niente Max: una potenza non ha prezzo",
      cb.afterLabel({ dataset: dsSolar, dataIndex: 0, parsed: { y: 1.8 } }), ["Total: 1,80€"]);

check("asse Y in euro", c.options.scales.y.ticks.callback(2), "2,00€");

vm.runInContext("moneyMode = false;", CTX);
CTX.drawBarChart(["lun", "mar"], totals, "Settimana");
c = creati[creati.length - 1];
const cbK = c.options.plugins.tooltip.callbacks;
check("in kWh il Max torna",
      cbK.afterLabel({ dataset: serie(c, "Solar (kWh)"), dataIndex: 0, parsed: { y: 20 } }),
      ["Total: 20,00 kWh", "Max: 5,00 kW"]);
check("asse Y in kWh resta il numero", c.options.scales.y.ticks.callback(2), 2);

// --- il ridisegno al cambio valuta ------------------------------------------
console.log("--- il tasto valuta ridisegna il grafico del periodo ---");
const ridisegna = vm.runInContext("lastChart", CTX);
check("il periodo lascia il modo di ridisegnarsi", typeof ridisegna, "function");

const prima = creati.length;
vm.runInContext("moneyMode = true;", CTX);
ridisegna();
check("ridisegna una volta sola", creati.length - prima, 1);
check("e le serie sono quelle in euro", etichette(creati[creati.length - 1]),
      ["Giardino (€)", "Garage (€)", "PV Saved (€)", "Grid Export (€)", "Grid Import (€)"]);

// --- impianto a una wallbox: barra EV unica ---------------------------------
console.log("--- barra EV unica ---");
// una sola wallbox configurata e una sola nei dati: il grafico non spezza
CTX.window.OCPP_WALLBOX_NAMES = { wallbox01: "giardino" };
const soloUna = totals.map(t => ({
  ...t,
  chargeByWb: { wallbox01: t.chargeByWb.wallbox01 },
  pvChargedByWb: { wallbox01: t.pvChargedByWb.wallbox01 },
}));
for (const t of soloUna) t.money = CTX.dayMoney("20260615", t);

vm.runInContext("moneyMode = true;", CTX);
CTX.drawBarChart(["lun", "mar"], soloUna, "Settimana");
c = creati[creati.length - 1];

check("una barra EV sola", etichette(c)[0], "EV Charged (€)");
// 15 e 10 kWh caricati, 6 e 4 di solare -> 9 e 6 kWh comprati a 0,30
check("il suo valore e' il costo totale", serie(c, "EV Charged (€)").data, [2.7, 1.8]);
check("niente scomposizione da aggiungere",
      c.options.plugins.tooltip.callbacks.afterLabel(
        { dataset: serie(c, "EV Charged (€)"), dataIndex: 0, parsed: { y: 2.7 } }),
      ["Total: 2,70€"]);

CTX.window.OCPP_WALLBOX_NAMES = { wallbox01: "giardino", wallbox02: "garage" };

// --- il giorno non deve ridisegnarsi ----------------------------------------
console.log("--- la vista giorno resta in kW ---");
const giornoSrc = grab("drawHistoryChart");
check("il grafico del giorno azzera il ridisegno", /lastChart = null;/.test(giornoSrc), true);
const handler = src.slice(src.indexOf('getElementById("btnMoney").onclick'));
check("il tasto ridisegna solo se c'e' un grafico a periodo",
      /if \(lastChart\) lastChart\(\);/.test(handler.slice(0, 320)), true);

console.log(ok ? "TUTTO OK" : "QUALCOSA NON TORNA");
