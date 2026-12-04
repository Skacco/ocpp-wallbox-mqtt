// Esegue il vero blocco pausa/ripresa del refresh con DOM e selezione finti.
const fs = require("fs");
const vm = require("vm");

// Percorso dei file da provare: ricavato da dove sta questo banco, cosi' la
// cartella si puo' spostare o clonare altrove senza toccare niente.
const path = require("path");
const WWW = path.join(__dirname, "..", "ocpp_wallbox_mqtt", "rootfs", "var", "www");

const P = process.env.SCRIPT_JS || path.join(WWW, "script.js");
const src = fs.readFileSync(P, "utf8");
const start = src.indexOf("    let followBottom = true;");
const end = src.indexOf('document.addEventListener("selectionchange", resumeRefresh);');
const block = src.slice(start, end + 80);

function build({ mode = "live", refresh = "2000", atBottom = true } = {}) {
  const calls = { start: 0, stop: 0, load: 0 };
  const win = {};
  const state = { atBottom, selection: null };

  const elLog = {
    handlers: {},
    addEventListener(ev, fn) { this.handlers[ev] = fn; },
    contains: (n) => n === "nodo-nel-log",
  };
  const btnBottom = { style: {}, addEventListener() {} };
  const elRefresh = { value: refresh, addEventListener() {} };
  const elFilter = { addEventListener() {} };
  const elLines = { addEventListener() {} };

  const ctx = {
    console,
    elLog, elRefresh, elFilter, elLines, btnBottom,
    load: () => { calls.load++; },
    document: {
      documentElement: { get scrollHeight() { return state.atBottom ? 1000 : 5000; } },
      handlers: {},
      addEventListener(ev, fn) { this.handlers[ev] = fn; },
    },
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.currentMode = mode;
  ctx.scrollY = 0;
  ctx.innerHeight = 1000;
  ctx.startLive = () => { calls.start++; };
  ctx.stopLive = () => { calls.stop++; };
  ctx.getSelection = () => state.selection;
  ctx.addEventListener = (ev, fn) => { ctx.handlers = ctx.handlers || {}; ctx.handlers[ev] = fn; };
  ctx.handlers = {};

  vm.createContext(ctx);
  vm.runInContext(block, ctx);

  return {
    ctx, calls, elRefresh, elLog, state,
    scrollTo(bottom) { state.atBottom = bottom; ctx.handlers.scroll(); },
    // come nel browser: anchorNode e' un nodo di TESTO dentro una riga del log
    select(inLog) {
      const testo = { nodeType: 3, parentNode: inLog ? "nodo-nel-log" : "altrove" };
      state.selection = { isCollapsed: false, rangeCount: 1, anchorNode: testo };
      if (inLog) elLog.handlers.selectstart();
      ctx.document.handlers.selectionchange();
    },
    clearSelection() {
      state.selection = { isCollapsed: true, rangeCount: 0, anchorNode: null };
      ctx.document.handlers.selectionchange();
    },
  };
}

let ok = true;
function check(name, got, want) {
  const good = got === want;
  ok = ok && good;
  console.log(`${good ? "ok " : "NO "} ${name.padEnd(48)} -> ${got} (atteso ${want})`);
}

// 1) scroll all'indietro: si spegne
let e = build();
e.scrollTo(false);
check("scroll su: refresh spento", e.elRefresh.value, "0");
check("scroll su: timer fermato", e.calls.stop, 1);

// 2) torno in fondo: riparte da solo col valore di prima
e.scrollTo(true);
check("ritorno in fondo: refresh ripristinato", e.elRefresh.value, "2000");
check("ritorno in fondo: timer riavviato", e.calls.start, 1);
check("ritorno in fondo: log riletto subito", e.calls.load, 1);

// 3) selezione nel log: si spegne e NON riparte finche' resta selezionato
e = build();
e.select(true);
check("selezione: refresh spento", e.elRefresh.value, "0");
e.scrollTo(true);                       // sono in fondo ma sto ancora selezionando
check("in fondo con selezione viva: resta spento", e.elRefresh.value, "0");
e.clearSelection();                     // click a vuoto
check("selezione annullata: riparte", e.elRefresh.value, "2000");

// 4) selezione annullata ma ancora a meta' log: resta spento
e = build();
e.select(true);
e.scrollTo(false);
e.clearSelection();
check("annullata ma non in fondo: resta spento", e.elRefresh.value, "0");
e.scrollTo(true);
check("poi torno in fondo: riparte", e.elRefresh.value, "2000");

// 4b) selezione fuori dal log (es. nell'header): non blocca la ripresa
e = build();
e.scrollTo(false);                      // spento dallo scroll
e.state.selection = { isCollapsed: false, rangeCount: 1,
                      anchorNode: { nodeType: 3, parentNode: "altrove" } };
e.scrollTo(true);
check("selezione fuori dal log: riparte", e.elRefresh.value, "2000");

// 5) OFF scelto dall'utente: non lo tocca nessuno
e = build({ refresh: "0" });
e.scrollTo(false);
e.scrollTo(true);
check("OFF a mano: resta OFF", e.elRefresh.value, "0");
check("OFF a mano: nessun avvio", e.calls.start, 0);

// 6) intervallo diverso: ripristina quello, non un default
e = build({ refresh: "5000" });
e.scrollTo(false);
e.scrollTo(true);
check("ripristina l'intervallo scelto", e.elRefresh.value, "5000");

// 7) in GRAPH non si tocca niente
e = build({ mode: "history" });
e.scrollTo(false);
check("in GRAPH: refresh intatto", e.elRefresh.value, "2000");
check("in GRAPH: nessuno stop", e.calls.stop, 0);

// ------------------------------------------- il pulsante "Go to bottom" ---
// Serve solo a chi non e' gia' in fondo: la' non farebbe niente e toglie
// spazio alla riga del filtro, che su mobile ne ha poco.
console.log("--- Go to bottom compare solo quando serve ---");

const btnDopoScroll = (opts) => {
  const e = build(opts);
  e.ctx.handlers.scroll();
  return e.ctx.btnBottom.style.display;
};

check("in fondo: nascosto", btnDopoScroll({ atBottom: true }), "none", "none");
check("risalito: visibile", btnDopoScroll({ atBottom: false }), "", "");
check("in GRAPH non compare, anche se risalito",
      btnDopoScroll({ atBottom: false, mode: "history" }), "none", "none");
check("si nasconde gia' alla costruzione, senza scrollare",
      build({ atBottom: true }).ctx.btnBottom.style.display, "none", "none");

console.log(ok ? "TUTTO OK" : "QUALCOSA NON TORNA");
