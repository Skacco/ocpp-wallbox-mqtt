// Prove sulla scomposizione per wallbox del FV, con le funzioni vere.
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
  throw new Error("fine non trovata per " + name);
}

const names = { wallbox01: "giardino", wallbox02: "garage" };
const ctx = { console, Intl, window: { OCPP_WALLBOX_NAMES: names } };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(
  'Number.prototype.toLocaleString = function(l, o){ return Intl.NumberFormat("it-IT", o).format(this); };',
  ctx);
for (const f of ["fmtNum", "ucfirst", "wbShort", "wbConfiguredCount", "wbIdentifyNeeded",
                 "wbBreakdownParts", "pvKwhByWallbox", "wbPvPctParts", "sumSessionPv",
                 "kwhByWallbox", "mergeKwhByWallbox"]) {
  vm.runInContext(grab(f), ctx);
}

let ok = true;
const check = (name, got, want) => {
  const good = JSON.stringify(got) === JSON.stringify(want);
  ok = ok && good;
  console.log(`${good ? "ok " : "NO "} ${name.padEnd(50)} -> ${JSON.stringify(got)}`);
};

const S = (wb, kwh, pvKwh) => ({ wb, kwh, pvKwh });

console.log("--- FV per wallbox dalle sessioni ---");
const meta = [S("wallbox01", 10, 6), S("wallbox02", 5, 2), S("wallbox01", 4, 4)];
check("somma per wallbox", ctx.pvKwhByWallbox(meta), { wallbox01: 10, wallbox02: 2 });
check("totale coerente con sumSessionPv", ctx.sumSessionPv(meta), 12);
check("una sessione senza col 11 -> niente split",
      ctx.pvKwhByWallbox([S("wallbox01", 10, 6), S("wallbox02", 5, null)]), null);
check("nessuna sessione", ctx.pvKwhByWallbox([]), null);

console.log("--- percentuali per wallbox ---");
const charge = ctx.kwhByWallbox(meta);            // {wallbox01:14, wallbox02:5}
check("kWh per wallbox", charge, { wallbox01: 14, wallbox02: 5 });
check("percentuale sul proprio caricato",
      ctx.wbPvPctParts(ctx.pvKwhByWallbox(meta), charge),
      ["Giardino 71%", "Garage 40%"]);
check("wallbox senza caricato: saltata",
      ctx.wbPvPctParts({ wallbox01: 3, wallbox02: 1 }, { wallbox01: 6, wallbox02: 0 }),
      ["Giardino 50%"]);
check("oltre il 100 viene tagliato",
      ctx.wbPvPctParts({ wallbox01: 9, wallbox02: 1 }, { wallbox01: 6, wallbox02: 4 }),
      ["Giardino 100%", "Garage 25%"]);
check("niente dato -> niente righe", ctx.wbPvPctParts(null, charge), []);

console.log("--- kWh FV in riga ---");
check("righe PV Charged", ctx.wbBreakdownParts(ctx.pvKwhByWallbox(meta), ""),
      ["Giardino 10,00", "Garage 2,00"]);

console.log("--- periodo: un giorno senza split annulla tutto ---");
const giorni = [
  { hasData: true, pvChargedByWb: { wallbox01: 3 } },
  { hasData: true, pvChargedByWb: null },
  { hasData: false, pvChargedByWb: null },
];
const pvSplitOk = (ts) => ts.every(t => !t.hasData || t.pvChargedByWb);
check("un giorno senza col 11", pvSplitOk(giorni), false);
check("tutti i giorni col dato",
      pvSplitOk([{ hasData: true, pvChargedByWb: { wallbox01: 3 } },
                 { hasData: false, pvChargedByWb: null }]), true);
check("merge fra giorni",
      ctx.mergeKwhByWallbox([{ wallbox01: 3, wallbox02: 1 }, { wallbox01: 2 }]),
      { wallbox01: 5, wallbox02: 1 });

console.log(ok ? "TUTTO OK" : "QUALCOSA NON TORNA");
