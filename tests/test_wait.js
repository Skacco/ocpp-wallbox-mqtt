// Esegue il vero blocco "versione + aggiornamento" di script.js con DOM, fetch
// e orologio finti: l'attesa dopo UPDATE NOW deve concludersi sempre, da sola.
const fs = require("fs");
const vm = require("vm");

// Percorso dei file da provare: ricavato da dove sta questo banco, cosi' la
// cartella si puo' spostare o clonare altrove senza toccare niente.
const path = require("path");
const WWW = path.join(__dirname, "..", "ocpp_wallbox_mqtt", "rootfs", "var", "www");

const P = process.env.SCRIPT_JS || path.join(WWW, "script.js");
const src = fs.readFileSync(P, "utf8");
const block = src.slice(src.indexOf("/* ===== Versione del server perl e aggiornamento"));

const V = (over = {}) => Object.assign({
  repo: "https://gitlab.com/skaccox/ocpp-mqtt-perl-server.git", ref: "main",
  local: "aaa", local_short: "aaa1234", local_version: "2.0059",
  remote: "bbb", remote_short: "bbb5678", remote_version: "2.0060",
  behind: 1, ahead: 0, update_available: true, pinned: false, dirty: false,
  pending: false, last_update: null, restart_error: "", charging: false,
  auto_update: false, error: "", checked: 100,
}, over);

function el() {
  const node = {
    _html: "", history: [],
    textContent: "", title: "",
    style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {} },
    handlers: {},
    addEventListener(ev, fn) { this.handlers[ev] = fn; },
  };
  Object.defineProperty(node, "innerHTML", {
    get() { return this._html; },
    set(v) { this._html = v; this.history.push(v.replace(/\s+/g, " ").trim()); },
  });
  return node;
}

const json = (body) => ({
  ok: true,
  headers: { get: () => "application/json" },
  json: async () => body,
  text: async () => JSON.stringify(body),
});

function run(state) {
  const nodes = { verWrap: el(), btnVersion: el(), verText: el(), updatePanel: el() };
  const clock = { t: 1000 };
  const queue = [];

  const ctx = {
    console, JSON, Math,
    Date: new Proxy(Date, { get: (t, k) => (k === "now" ? () => clock.t : t[k]) }),
    setTimeout: (fn, ms) => { queue.push({ fn, at: clock.t + (ms || 0) }); return queue.length; },
    clearTimeout: () => {},
    document: { getElementById: (id) => nodes[id] || null, addEventListener: () => {} },
    fetch: async (url) => {
      if (url.startsWith("update")) { state.posted = true; return json({ ok: true }); }
      if (state.dead) throw new Error("network");
      return json(state.v);
    },
  };
  ctx.globalThis = ctx;
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(block, ctx);
  return { nodes, queue, clock };
}

// timer in ordine di scadenza, come nel browser
async function drain(env, maxJobs) {
  for (let i = 0; i < maxJobs; i++) {
    for (let k = 0; k < 4; k++) await new Promise((r) => setImmediate(r));
    if (!env.queue.length) break;
    env.queue.sort((a, b) => a.at - b.at);
    const job = env.queue.shift();
    env.clock.t = Math.max(env.clock.t, job.at);
    job.fn();
  }
  for (let k = 0; k < 4; k++) await new Promise((r) => setImmediate(r));
}

async function scenario(name, after, expect, opts = {}) {
  const state = { v: V(), dead: false, posted: false };
  const env = run(state);
  const press = (act) => env.nodes.updatePanel.handlers.click({
    stopPropagation() {},
    target: { closest: () => ({ dataset: { act } }) },
  });

  await drain(env, 2);                                              // primo controllo
  env.nodes.btnVersion.handlers.click({ stopPropagation() {} });    // apre il pannello
  // "Check now": si lascia risolvere la fetch ma NON si fanno scattare i timer,
  // cosi' il ridisegno differito del messaggio verde resta in sospeso come
  // quando si preme UPDATE NOW subito dopo
  if (opts.checkFirst) { press("check"); await drain(env, 0); }
  env.nodes.updatePanel.handlers.click({                            // preme UPDATE NOW
    stopPropagation() {},
    target: { closest: () => ({ dataset: { act: "go" } }) },
  });
  // il server ci mette un po' a tornare: intanto scattano gli altri timer
  await drain(env, opts.backAfter || 1);
  after(state);                                                     // il server torna cosi'
  await drain(env, 60);

  const html = env.nodes.updatePanel.innerHTML.replace(/\s+/g, " ").trim();
  const closed = env.nodes.updatePanel.style.display === "none";
  const ok = state.posted && expect(html, closed, env.nodes.updatePanel.history);
  console.log(`${ok ? "ok " : "NO "} ${name.padEnd(26)} -> ${closed ? "[chiuso] " : ""}${html.slice(0, 70)}`);
  return ok;
}

(async () => {
  let all = true;
  const t = async (...a) => { all = (await scenario(...a)) && all; };

  // il commit e' cambiato: finito, e il pannello si chiude da solo
  await t("commit cambiato", (s) => {
    s.v = V({ local: "bbb", local_short: "bbb5678", local_version: "2.0060",
              update_available: false, behind: 0 });
  }, (html, closed) => closed && /Server updated/.test(html));

  // stesso commit, ma run.sh ha scritto "ok": e' finito lo stesso
  await t("stesso commit, esito ok", (s) => {
    s.v = V({ last_update: { status: "ok", when: "2026-09-07 12:00:00",
                             message: "aggiornato", target: "bbb" } });
  }, (html, closed) => closed && /Server updated/.test(html));

  // run.sh ha rifiutato: il motivo si legge e l'attesa finisce
  await t("pull rifiutato", (s) => {
    s.v = V({ last_update: { status: "error", when: "2026-09-07 12:00:00",
                             message: "pull rifiutato: branch divergente", target: "bbb" } });
  }, (html) => /branch divergente/.test(html) && /Close/.test(html));

  // il flag resta li': si arrende dicendo cosa fare
  await t("resta in sospeso", (s) => { s.v = V({ pending: true }); },
    (html) => /Still nothing/.test(html) && /Check now/.test(html));

  // il server non risponde piu'
  await t("server muto", (s) => { s.dead = true; },
    (html) => /Still nothing/.test(html));

  // il supervisor rifiuta il riavvio
  await t("riavvio rifiutato", (s) => { s.v = V({ restart_error: "403 Forbidden" }); },
    (html) => /Restart request refused/.test(html));

  // non e' cambiato niente e nessun esito nuovo: non e' partito
  await t("niente e' successo", () => {},
    (html) => /Nothing was updated/.test(html));

  // Check now e subito UPDATE NOW: il ridisegno differito del messaggio verde
  // non deve rimettere a schermo il pannello con "Update now" durante l'attesa
  await t("check e poi update", (s) => {
    s.v = V({ local: "bbb", local_short: "bbb5678", local_version: "2.0060",
              update_available: false, behind: 0 });
  }, (html, closed, history) => {
    const i = history.findIndex((h) => /Updating/.test(h));
    const dopo = history.slice(i + 1);
    return closed && /Server updated/.test(html) &&
           !dopo.some((h) => /Update now/.test(h));
  }, { checkFirst: true, backAfter: 5 });

  console.log(all ? "TUTTO OK" : "QUALCOSA NON TORNA");
})();
