// Prove sulle funzioni vere di history.js: nomi, scomposizione, tooltip.
const fs = require("fs");
const vm = require("vm");

// Percorso dei file da provare: ricavato da dove sta questo banco, cosi' la
// cartella si puo' spostare o clonare altrove senza toccare niente.
const path = require("path");
const WWW = path.join(__dirname, "..", "ocpp_wallbox_mqtt", "rootfs", "var", "www");

const P = path.join(WWW, "history.js");
const src = fs.readFileSync(P, "utf8");

let ok = true;
const check = (name, got, want) => {
  const good = JSON.stringify(got) === JSON.stringify(want);
  ok = ok && good;
  console.log(`${good ? "ok " : "NO "} ${name.padEnd(46)} -> ${JSON.stringify(got)}`);
};

// --- helper puri: si estraggono le dichiarazioni di funzione dal file -------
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

const names = { wallbox01: "giardino", wallbox02: "garage" };
const ctx = { console, Intl, window: { OCPP_WALLBOX_NAMES: names } };
ctx.globalThis = ctx;
vm.createContext(ctx);
// locale forzato: il banco non deve dipendere dalla lingua della macchina
vm.runInContext(
  'Number.prototype.toLocaleString = function(l, o){ return Intl.NumberFormat("it-IT", o).format(this); };',
  ctx);
for (const f of ["fmtNum", "ucfirst", "wbShort", "wbConfiguredCount", "wbIdentifyNeeded",
                 "wbBreakdownParts", "wbBreakdownText"]) {
  vm.runInContext(grab(f), ctx);
}

console.log("--- nomi ---");
check("minuscolo da ocpp.ini", ctx.wbShort("wallbox01"), "Giardino");
check("secondo nome", ctx.wbShort("wallbox02"), "Garage");
check("gia' maiuscolo resta", ctx.ucfirst("Garage"), "Garage");
check("id senza nome", ctx.wbShort("box-nord"), "Box-nord");
check("convenzione wallboxNN", (() => {
  ctx.window.OCPP_WALLBOX_NAMES = {};
  const r = ctx.wbShort("wallbox03");
  ctx.window.OCPP_WALLBOX_NAMES = names;
  return r;
})(), "EV3");

console.log("--- scomposizione (niente parentesi, pezzi separati) ---");
check("due wallbox", ctx.wbBreakdownParts({ wallbox01: 5, wallbox02: 2 }, ""),
      ["Giardino 5,00", "Garage 2,00"]);
check("una sola wallbox nei dati, impianto doppio",
      ctx.wbBreakdownParts({ wallbox02: 2 }, ""), ["Garage 2,00"]);
check("testo unito col punto", ctx.wbBreakdownText({ wallbox01: 5, wallbox02: 2 }, ""),
      "Giardino 5,00 · Garage 2,00");

// --- il callback label del tooltip, preso dal file -------------------------
// conteggio graffe: cercare un "}," a indentazione fissa tagliava nel punto
// sbagliato, perche' il corpo del callback ne contiene altri
function arrowAt(marker) {
  const i = src.indexOf(marker);
  if (i < 0) throw new Error("manca " + marker);
  const b = src.indexOf("{", i + marker.indexOf("=>"));
  let depth = 0;
  for (let k = b; k < src.length; k++) {
    if (src[k] === "{") depth++;
    else if (src[k] === "}") { depth--; if (depth === 0) return src.slice(i + marker.indexOf("(item)"), k + 1); }
  }
  throw new Error("fine non trovata per " + marker);
}
const labelSrc = arrowAt("label: (item) => {");

function makeLabel(evLabel) {
  const c = { console, Intl, wbShort: ctx.wbShort, fmtNum: ctx.fmtNum, evLabel };
  c.globalThis = c;
  vm.createContext(c);
  return vm.runInContext("(" + labelSrc + ")", c);
}

const dsEv = (label) => ({ label });
const wbDs = (wb, vals) => ({ label: `${wb} (kW)`, wbKey: wb, data: vals.map(y => ({ y })) });

console.log("--- tooltip ---");
let label = makeLabel("EV Power (kW)");
let chart = { data: { datasets: [
  dsEv("EV Power (kW)"),
  wbDs("wallbox01", [4.0]),
  wbDs("wallbox02", [3.2]),
] } };

check("riga EV con i due valori",
      label({ dataset: chart.data.datasets[0], parsed: { y: 7.2 }, dataIndex: 0, chart }),
      "EV Power (kW): 7,20 (Giardino 4,00 · Garage 3,20)");

check("riga rete resta semplice",
      label({ dataset: { label: "Grid Power (kW)" }, parsed: { y: -0.9 }, dataIndex: 0, chart }),
      "Grid Power (kW): -0,90");

chart = { data: { datasets: [dsEv("EV Power (kW)"), wbDs("wallbox02", [3.2])] } };
check("una wallbox sola fra parentesi",
      label({ dataset: chart.data.datasets[0], parsed: { y: 3.2 }, dataIndex: 0, chart }),
      "EV Power (kW): 3,20 (Garage 3,20)");

// giorno con una sola wallbox: la curva si chiama col suo nome e non ha parentesi
label = makeLabel("Garage Power (kW)");
chart = { data: { datasets: [dsEv("Garage Power (kW)")] } };
check("curva rinominata, niente scomposizione",
      label({ dataset: chart.data.datasets[0], parsed: { y: 3.2 }, dataIndex: 0, chart }),
      "Garage Power (kW): 3,20");

label = makeLabel("EV Power (kW)");
chart = { data: { datasets: [dsEv("EV Power (kW)"), wbDs("wallbox01", [null])] } };
check("valore mancante: niente parentesi vuote",
      label({ dataset: chart.data.datasets[0], parsed: { y: null }, dataIndex: 0, chart }),
      "EV Power (kW): —");

// --- il filtro nasconde le righe per-wallbox dal tooltip -------------------
// quello del tooltip, non il filtro della legenda del grafico a barre
const fi = src.indexOf("filter: (item) => !item.dataset.wbKey");
if (fi < 0) throw new Error("manca il filter del tooltip");
const fsrc = src.slice(fi + "filter: ".length, src.indexOf(",", fi));
const filt = vm.runInNewContext("(" + fsrc + ")", {});
console.log("--- filtro righe tooltip ---");
check("riga per-wallbox esclusa", filt({ dataset: { wbKey: "wallbox01" } }), false);
check("riga EV inclusa", filt({ dataset: { label: "EV Power (kW)" } }), true);

console.log(ok ? "TUTTO OK" : "QUALCOSA NON TORNA");
