# Hage 2027

**Det veks og gror, på 67 grader nord.**

En enkel norsk nettside for sesongplan, vedtatte
vekster og en privat, lokal hagedagbok.

## Første versjon

- Rolig sesongoversikt, tilpasset at dyrkingsdatoer må vurderes lokalt.
- Bare vedtatte vekster: to squashplanter, 2,5 kg Mandel og gulrøtter.
- Dagbok med dato, sted og skille mellom observasjon, beslutning og idé.
- Lokal lagring, JSON-eksport og import som bevarer eksisterende notater.
- Mobilvennlig side uten eksterne fonter, analyseverktøy eller avhengigheter.

Nettsiden og kildekoden er offentlige. Det opprinnelige håndoverdokumentet,
familieopplysninger, bilder og dagboknotater legges ikke i repositoriet.
Notater lagres i nettleserens localStorage, ikke på GitHub eller Azure. De følger ikke
automatisk med til andre enheter, nettlesere eller en ny nettadresse.
Eksporter jevnlig til et privat arkiv. Importer eksportfilen på en annen
enhet ved behov. Lokal lagring er ikke kryptert eller en sikkerhetskopi.

## Neste små etapper

1. Bruk dagboken til ett faktisk notat og behold et bilde av vekstlysene
   i et privat bildearkiv. Ingen oppgave merkes automatisk utført.
2. Velg neste behov ut fra bruk: en liten ukeplan, en plantelogg eller
   målinger med enheter og kilder. Ikke bygg alt samtidig.
3. Vurder et privat fotoarkiv og bokkapitler før noen personlige bilder
   eller fortellinger publiseres.
4. Hvis automatisk synkronisering blir nødvendig, vurder innebygd
   innlogging i Azure Static Web Apps, et administrert API og separat
   Azure Storage for notater. API-et må begrense tilgang til godkjente
   familiemedlemmer, ikke alle som kan logge inn. Fotoarkivet kan
   fortsatt være privat og separat. Ingen av disse delene er implementert.
5. Påminnelser krever en faktisk planlagt tjeneste eller kalenderintegrasjon.
   Nettsiden alene oppretter eller sender ingen varsler.

## Lokal utvikling og kontroll

Node.js 24. Ingen pakker trenger installasjon.

```powershell
npm run check
npm test
npm run build
```

Server `dist` med en lokal HTTP-server for å teste ES-modulene; ikke åpne
HTML-filen direkte som `file://`. For eksempel, hvis Python er tilgjengelig:

```powershell
python -m http.server 8080 --directory dist --bind 127.0.0.1
```

## Hosting og kostnadsvalg · 29. desember 2026

Primær Azure-adresse:
https://agreeable-forest-041f30210.8.azurestaticapps.net/

GitHub Pages er også tilgjengelig:
https://ragnhild.github.io/hage-2027/

Begge viser samme nettsted, men har hver sin lokale dagbok. Bruk eksport
og import hvis du bytter adresse. Velg gjerne Azure-adressen til daglig bruk.

Azure-oppsettet er isolert i ressursgruppen `hage-2027-rg`:

| Ressurs | Valg | Kostnad i første versjon |
| --- | --- | --- |
| Static Web App `hage-2027` | Free, Central US | Gratis innenfor Free-kvotene |
| API / App Service | Ikke opprettet | Ingen ny ressurs |
| Database / Storage | Ikke opprettet | Ingen ny ressurs |
| Eget domene | Ikke kjøpt | Gratis standardadresse brukes |

Abonnement: eksisterende Visual Studio Enterprise Subscription.
West Europe ble forsøkt, men Azure avviste nye kunder for dette
abonnementet. Central US ble deretter opprettet. Frontendinnhold
distribueres globalt; ingen private dagbokdata lagres i Azure nå.
Region og datalagring vurderes på nytt før en backend tas i bruk.

Kosmoholm ble undersøkt som referanse. Det kjører frontend og API på
App Service med Basic B1-plan, samt Azure SQL. Vi gjenbruker prinsippet
med GitHub Actions og Azure, men ikke den større infrastrukturen.
Ingen kosmoholm-ressurser eller data er endret.

Free-nivået har blant annet 250 MB per app og en båndbreddekvote.
Overskridelse krever et nytt valg; prosjektet oppgraderer ikke automatisk
til Standard. Senere API, lagring og overvåking kan ha egne kostnader.

Kilder:
- https://learn.microsoft.com/en-us/azure/static-web-apps/plans
- https://azure.microsoft.com/en-us/pricing/details/app-service/static/

## Publisering

GitHub Actions tester og bygger siden og publiserer `dist` til GitHub
Pages ved push til `main`. Pages skal ha GitHub Actions som kilde.
En separat workflow publiserer samme bygg til Azure Static Web Apps.
Azure-tokenet ligger kun i GitHub Actions-hemmeligheten
`AZURE_STATIC_WEB_APPS_API_TOKEN`, aldri i kildekoden.
Alle ressurslenker er relative, så begge nettadressene fungerer.

Ingen egendefinert domene eller betalt tjeneste er nødvendig. Statiske
planoppdateringer gjøres i `content.js`; dette endrer ikke lokale notater.
