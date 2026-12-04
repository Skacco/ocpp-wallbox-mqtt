// Colore delle righe di ricarica nel log: chi carica, e con quanta potenza.
const fs = require("fs");
const vm = require("vm");

// Percorso dei file da provare: ricavato da dove sta questo banco, cosi' la
// cartella si puo' spostare o clonare altrove senza toccare niente.
const path = require("path");
const WWW = path.join(__dirname, "..", "ocpp_wallbox_mqtt", "rootfs", "var", "www");

const P = process.env.SCRIPT_JS ||
  path.join(WWW, "script.js");
const src = fs.readFileSync(P, "utf8");

let ok = true;
const check = (name, got, want) => {
  const good = JSON.stringify(got) === JSON.stringify(want);
  ok = ok && good;
  console.log(`${good ? "ok " : "NO "} ${name.padEnd(48)} -> ${JSON.stringify(got)}`);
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

function build(nomi) {
  const ctx = { console, window: { OCPP_WALLBOX_NAMES: nomi } };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext("let WB_LOG = null;", ctx);
  for (const f of ["wbLogList", "wbOfLine", "classeChg"]) {
    vm.runInContext(grab(f), ctx);
  }
  return ctx;
}

// righe come le scrive il server: il nome della wallbox e la potenza in watt
const riga = (chi, p) => `2026-10-03 11:02:14 [${chi}] CHG* P=${p} kwh=12.4 W=-230`;

// ----------------------------------------------------- due wallbox ---------
console.log("--- impianto con due wallbox ---");
let ctx = build({ wallbox01: "giardino", wallbox02: "garage" });

check("giardino prende il primo colore", ctx.classeChg(riga("giardino", 3500)), " wb0");
check("garage prende il secondo", ctx.classeChg(riga("garage", 3500)), " wb1");
check("sotto i 2500 W lo stesso colore, smorzato",
      ctx.classeChg(riga("garage", 1400)), " wb1 lowP");
check("non e' piu' la potenza a dare il colore",
      [ctx.classeChg(riga("giardino", 1400)), ctx.classeChg(riga("garage", 1400))],
      [" wb0 lowP", " wb1 lowP"]);
check("vale anche col nome della sezione",
      ctx.classeChg(riga("wallbox02", 3500)), " wb1");
check("maiuscole e minuscole non contano",
      ctx.classeChg(riga("Garage", 3500)), " wb1");
check("riga che non nomina nessuna: si torna ai verdi",
      [ctx.classeChg("CHG* P=3500"), ctx.classeChg("CHG* P=900")],
      [" chgH", " chgL"]);
check("senza potenza vale zero watt", ctx.classeChg(riga("giardino", 0)), " wb0 lowP");

// --------------------------------------------------- una wallbox sola ------
console.log("--- impianto con una wallbox sola ---");
ctx = build({ wallbox01: "giardino" });
check("niente da distinguere: restano i due verdi",
      [ctx.classeChg(riga("giardino", 3500)), ctx.classeChg(riga("giardino", 900))],
      [" chgH", " chgL"]);

// ------------------------------------------------- nessuna configurata -----
console.log("--- mappa assente (server vecchio) ---");
ctx = build(undefined);
check("si comporta come prima",
      [ctx.classeChg("CHG* P=3500"), ctx.classeChg("CHG* P=900")],
      [" chgH", " chgL"]);

// --------------------------------------------- nomi con caratteri strani ---
console.log("--- nomi che sono anche simboli di espressione regolare ---");
ctx = build({ wallbox01: "box (nord)", wallbox02: "box+sud" });
check("il nome non viene letto come espressione",
      [ctx.classeChg(riga("box (nord)", 3500)), ctx.classeChg(riga("box+sud", 3500))],
      [" wb0", " wb1"]);

console.log(ok ? "TUTTO OK" : "QUALCOSA NON TORNA");
