# Banchi di prova

Provano le funzioni vere di `ocpp_wallbox_mqtt/rootfs/var/www/history.js` e
`script.js`, senza browser: ogni banco estrae dal sorgente le funzioni che gli
servono e le esegue in un contesto `vm` con un DOM finto.

Non c'e' niente da installare: serve solo `node`.

```
node tests/run.js            # tutti
node tests/run.js period     # solo i banchi col nome che contiene "period"
node tests/test_live.js      # uno solo, con tutte le sue righe
```

Ogni banco stampa una riga per controllo e chiude con `TUTTO OK`, e il
lanciatore mostra per esteso solo quelli che non tornano.

## Cosa copre ciascuno

| banco | cosa guarda |
|---|---|
| `test_period.js` | la barra delle statistiche: valori, scomposizioni per wallbox, modalita' denaro, colori, spiegazioni, ordine delle caselle |
| `test_anno.js` | la vista anno, che somma mesi invece di giorni, e la stima del solare per wallbox sui file vecchi |
| `test_barre.js` | il grafico di settimana/mese/anno, eseguito con un Chart.js finto: serie, tooltip, asse, ridisegno al cambio valuta |
| `test_tariffe.js` | i listini con data di validita' e la chiave della cache dei giorni |
| `test_factors.js` | i fattori di calibrazione: quelli di rete e quello delle wallbox, e dove questo non deve arrivare |
| `test_year.js` | la cache dei totali giornalieri |
| `test_pvwb.js` | la scomposizione del fotovoltaico fra le wallbox |
| `test_session.js` | i totali di sessione ai confini fra una ricarica e l'altra |
| `test_graph.js` | nomi delle wallbox e tooltip del grafico giornaliero |
| `test_live.js` | il grafico di LIVE ricostruito dal log, su righe vere |
| `test_logwb.js` | il colore delle righe di ricarica nel log |
| `test_wait.js` | il pannello di aggiornamento del server |
| `test_resume.js` | il refresh del log che si spegne e si riaccende da solo |

## Come sono fatti

I banchi non caricano la pagina: prendono dal file **le funzioni vere**, per
nome, e le eseguono isolate. Quando una prova riguarda qualcosa che il banco
non puo' eseguire - la lettura dei `.dat`, che vuole `fetch` - al suo posto
c'e' un controllo sul sorgente, che almeno tiene legata l'intenzione.

I numeri sono formattati secondo la lingua del browser, quindi i banchi
forzano `it-IT`: se no passerebbero o no a seconda della macchina.
