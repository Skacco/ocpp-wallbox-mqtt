// Lancia tutti i banchi e dice come e' andata.
//
//   node tests/run.js            tutti
//   node tests/run.js period     solo quelli il cui nome contiene "period"
//
// Ogni banco stampa le sue righe e chiude con "TUTTO OK": qui si guarda
// quella, e in coda si rimostra per esteso solo quello che non torna.
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const filtro = process.argv[2] || "";

const banchi = fs.readdirSync(__dirname)
  .filter(f => f.startsWith("test_") && f.endsWith(".js"))
  .filter(f => f.includes(filtro))
  .sort();

if (!banchi.length) {
  console.log(`nessun banco che contenga "${filtro}"`);
  process.exit(1);
}

let rotti = 0;

for (const banco of banchi) {
  let uscita = "";
  let esploso = false;

  try {
    uscita = execFileSync(process.execPath, [path.join(__dirname, banco)],
                          { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    // un banco che va in eccezione non arriva nemmeno a stampare l'esito
    uscita = (e.stdout || "") + (e.stderr || "");
    esploso = true;
  }

  const bene = !esploso && /TUTTO OK\s*$/.test(uscita.trim());
  console.log(`${bene ? "ok " : "NO "} ${banco.padEnd(20)}`);

  if (!bene) {
    rotti++;
    const righe = uscita.trimEnd().split("\n");
    for (const r of righe) {
      if (/^NO |Error|error|at /.test(r)) console.log("      " + r);
    }
  }
}

console.log(rotti ? `\n${rotti} banchi su ${banchi.length} non tornano`
                  : `\n${banchi.length} banchi, tutti a posto`);
process.exit(rotti ? 1 : 0);
