# Bustine e giochi

Sito personale per contare le bustine dei giochi da tavolo: collezione letta da BoardGameGeek, carte imbustate, scorte e piano di acquisto. Gira su Cloudflare Workers con un database D1.

## Pubblicazione
1. Cloudflare > Workers & Pages > Create application > Import a repository, scegli questo repo e conferma. Il database viene creato al primo deploy.
2. Nel Worker, Settings > Variables and Secrets, aggiungi come Secret:
   - `CODICE_SETUP`: un codice lungo inventato da te, serve solo per creare il primo account
   - `BGG_TOKEN`: il token dell'applicazione BGG, quando arriva
3. Apri il sito e crea il primo account, che diventa amministratore. Poi puoi eliminare `CODICE_SETUP`.

Ogni push su `main` aggiorna il sito.

## Logo BGG
BGG chiede il logo "Powered by BGG" sulle app pubbliche. Scaricalo da BGG e salvalo come `public/powered-by-bgg.png`: prende il posto del testo.

## Struttura
- `src/index.js`: server, account e lettura da BGG
- `public/`: pagina

## Sviluppo
`npm install`, poi `npm run dev`. I segreti locali vanno in `.dev.vars`, che non finisce nel repo.
