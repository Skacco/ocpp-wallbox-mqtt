// Il grafico di LIVE ricostruito dalle righe vere del log.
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

function build(nomi) {
  const ctx = { console, window: { OCPP_WALLBOX_NAMES: nomi } };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext("let WB_LOG = null;", ctx);
  const i = src.indexOf("const POTENZA_VALIDA_MS");
  vm.runInContext(src.slice(i, src.indexOf(";", i) + 1), ctx);
  for (const f of ["wbLogList", "wbOfLine", "chgHasPower", "parseLogTsMs",
                   "statiDaLog", "serieDaLog", "conAlfa", "coloreTotale",
                   "serieVive"]) {
    vm.runInContext(grab(f), ctx);
  }
  // coloreTotale guarda le serie del grafico: il banco gliele mette in mano
  vm.runInContext('const WB_CHART_COLORS = ["#bef264", "#c084fc"]; let sparkWb = [];', ctx);
  return ctx;
}

// righe copiate dal log vero, con due wallbox
const L = (t, g, b) =>
  `2026-10-26 14:${t}.325443 - L1 * V=234 A=2.8 W=-177.45 Solar=4214.0 (89, giardino: ${g}, garage: ${b} pv=89.9%)`;
const CHG = (t, chi, p) =>
  `2026-10-26 14:${t}.963099 - [${chi}] CHG* V=232.3 A=15.46 (O=16.01/3.71kW) P=${p} kWh=17.104 [T=34] Temp=45.78`;

const ctx = build({ wallbox01: "giardino", wallbox02: "garage" });

// ------------------------------------------------- lettura dello stato ----
console.log("--- stato di ciascuna wallbox ---");
const stati = ctx.statiDaLog([L("20:08", "STOP/SUSPEND", "CHARGE 11s")]);
check("una ferma e una che carica", [stati.get(0), stati.get(1)], ["STOP", "CHARGE"]);
check("di STOP/SUSPEND vale la prima parola",
      ctx.statiDaLog([L("20:08", "SUSPEND/CHARGE", "AVAIL")]).get(0), "SUSPEND");
check("conta l'ultima riga L*, non la prima",
      (() => {
        const m = ctx.statiDaLog([L("20:08", "CHARGE", "CHARGE"),
                                  L("21:08", "STOP/SUSPEND", "CHARGE 11s")]);
        return [m.get(0), m.get(1)];
      })(), ["STOP", "CHARGE"]);

// ------------------------------------------------------------ la serie ----
// Il pezzo di log della schermata: garage carica, giardino e' fermo.
const schermata = [
  CHG("20:19", "garage", 3590),
  L("20:28", "STOP/SUSPEND", "CHARGE"),
  L("20:38", "STOP/SUSPEND", "CHARGE"),
  CHG("20:50", "garage", 3800),
  L("20:58", "STOP/SUSPEND", "CHARGE"),
  L("21:09", "STOP/SUSPEND", "CHARGE"),
];

console.log("--- entrando in LIVE il grafico e' gia' pieno ---");
const serie = ctx.serieDaLog(schermata, 120);
check("un campione per riga di stato", serie.t.length, 4);
check("giardino a zero per tutto il tratto", serie.perWb[0], [0, 0, 0, 0]);
check("garage alla sua potenza, senza buchi", serie.perWb[1], [3.59, 3.59, 3.8, 3.8]);
check("il totale e' la somma", serie.tot, [3.59, 3.59, 3.8, 3.8]);
check("niente zeri fra una CHG* e l'altra", serie.tot.some(v => v === 0), false);

console.log("--- due che caricano insieme ---");
check("il totale somma le due",
      ctx.serieDaLog([CHG("20:19", "giardino", 2000),
                      CHG("20:50", "garage", 3800),
                      L("20:58", "CHARGE", "CHARGE")], 120).tot, [5.8]);

console.log("--- quando una smette ---");
check("lo zero lo dice lo stato",
      ctx.serieDaLog([CHG("20:19", "garage", 3800),
                      L("20:28", "STOP/SUSPEND", "CHARGE"),
                      L("20:58", "STOP/SUSPEND", "STOP/SUSPEND")], 120).perWb[1],
      [3.8, 0]);

check("una potenza vecchia di piu' di tre minuti non vale piu'",
      ctx.serieDaLog([CHG("20:19", "garage", 3800),
                      L("20:28", "STOP/SUSPEND", "CHARGE"),
                      L("24:00", "STOP/SUSPEND", "CHARGE")], 120).perWb[1],
      [3.8, 0]);

console.log("--- solo la coda ---");
check("piu' campioni del limite: restano gli ultimi",
      (() => {
        const righe = [CHG("20:19", "garage", 3800)];
        for (let i = 20; i < 30; i++) righe.push(L(`${i}:00`, "STOP/SUSPEND", "CHARGE"));
        const r = ctx.serieDaLog(righe, 3);
        return [r.t.length, r.perWb[0].length, r.perWb[1].length];
      })(), [3, 3, 3]);

// ------------------------------------------------------- il vecchio log ---
console.log("--- log di prima, senza nomi ---");
check("niente serie: il grafico resta come prima",
      ctx.serieDaLog(["2026-10-26 14:20:08.3 - L1 * V=234 (89, CHARGE)"], 120), null);
check("nessuna wallbox configurata: niente serie",
      build({}).serieDaLog(schermata, 120), null);

console.log("--- il colore del valore in punta ---");
const tinta = (serie) => {
  vm.runInContext(`sparkWb = ${JSON.stringify(serie)};`, ctx);
  return ctx.coloreTotale();
};
// con una sola che carica il totale E' la sua curva, ed e' quella che si vede
check("carica solo la seconda: il suo viola", tinta([[0, 0], [1.5, 1.75]]), "#c084fc");
check("carica solo la prima: il suo verde lime", tinta([[1.5, 2], [0, 0]]), "#bef264");
// con due il numero e' una somma, che wallbox non e'
check("caricano tutte e due: il verde del totale",
      tinta([[1.5, 2], [1.5, 1.75]]), "#22c55e");
check("nessuna che carica: il verde del totale", tinta([[0, 0], [0, 0]]), "#22c55e");
check("una wallbox sola: il verde di sempre", tinta([[1.5, 2]]), "#22c55e");
check("trasparenza dal colore", ctx.conAlfa("#c084fc", .35), "rgba(192, 132, 252, 0.35)");

console.log("--- cosa finisce nella legenda ---");
const legenda = (serie) => {
  const r = ctx.serieVive(serie, serie[0].length);
  return [r.vive.map(x => x.i), r.conValore];
};
// una ferma per tutto il tratto: niente curva e niente nome, sarebbe una
// riga appoggiata sull'asse
check("la wallbox sempre a zero sparisce", legenda([[0, 0], [1.5, 2.87]]),
      [[1], false]);
// con una sola accesa il valore e' gia' quello in punta: in legenda il nome
check("una sola accesa: nessun valore ripetuto", legenda([[0, 0], [1.5, 2.87]])[1], false);
check("due accese: il valore serve, il totale in punta e' un altro numero",
      legenda([[1.5, 2.0], [1.5, 2.87]]), [[0, 1], true]);
// ha caricato prima e ora e' a zero: la curva resta, il valore no
check("accesa prima, ferma adesso: resta la curva",
      legenda([[2.0, 0], [1.5, 2.87]]), [[0, 1], false]);
check("tutte ferme: legenda vuota", legenda([[0, 0], [0, 0]]), [[], false]);
check("serie di lunghezza sbagliata: scartata",
      ctx.serieVive([[1, 2], [3]], 2).vive.map(x => x.i), [0]);

console.log("--- lo stato che vede la pagina ---");
const statoPagina = (righe) => {
  const s = [...ctx.statiDaLog(righe).values()];
  if (!s.length) return null;
  return s.some(x => /^(CHARGE|UPDATING)$/.test(x)) ? "CHARGE" : s[0];
};
check("una sola che carica basta", statoPagina([L("20:08", "STOP/SUSPEND", "CHARGE")]), "CHARGE");
check("nessuna che carica", statoPagina([L("20:08", "STOP/SUSPEND", "AVAIL")]), "STOP");
check("niente righe: niente stato", statoPagina([]), null);

console.log(ok ? "TUTTO OK" : "QUALCOSA NON TORNA");
