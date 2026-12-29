# Hage 2027

**Det veks og gror, på 67 grader nord.**

Planer, hagedagbok og et privat familierom med oppgaver, frø og utstyr,
originalbilder og ideer til illustrasjoner.

- Azure: https://agreeable-forest-041f30210.8.azurestaticapps.net/
- Offentlig Pages-speil: https://ragnhild.github.io/hage-2027/

Nettsiden og kildekoden er offentlige. Familierommets data og bilder er
private; de lagres ikke i GitHub. Håndoverdokumenter, familieidentiteter,
invitasjonslenker og personlige bilder skal aldri legges i repositoriet.
Den offentlige siden har ingen analyseverktøy eller eksterne fonter.

## Bruk familierommet

Bruk **Azure-adressen**, aksepter familieinvitasjonen, og logg inn med den
inviterte GitHub- eller Microsoft-kontoen. Vanlig innlogging gir ikke adgang.
Alle inviterte bidrar til **samme** plan, beholdning og bildearkiv.
Ingen personlige gallerier eller særskilte rettigheter er laget.
Pages har ingen backend og viser derfor bare lenken til Azure.

Invitasjoner opprettet i Azure blir **ikke sendt på e-post automatisk**.
Bruk `scripts/invite-family.ps1` for å opprette og sende personlige lenker
via Azure Communication Services Email. Mottakeren åpner lenken og logger inn
med kontoen invitasjonen gjelder. For Microsoft må adressen være knyttet
til en Microsoft-konto. Lenken gjelder i høyst sju dager; ved utløp må
en ny opprettes. Vanlig innlogging erstatter ikke dette første steget.
Se [Microsofts fremgangsmåte](https://learn.microsoft.com/en-us/azure/static-web-apps/authentication-custom#manage-roles).

### Flere hager og drivhus

Stedsfeltene er frie navn, ikke en fast liste over to hager. Bruk samme
navn på oppgaver, beholdning, bilder og prompter som hører til samme hage,
drivhus eller bed. Lagrede steder fra familierommet blir forslag i alle
dets stedsfelt. Et navn kan være opptil 120 tegn på én linje.
Eksisterende steder og registreringer beholdes; ingen migrering er nødvendig.
Den lokale dagboken støtter også egne steder, men dens forslag er lokale
og blir ikke sendt til familierommet.

### Høstelogg

Familierommet har en delt høstelogg med vekst, dato, hage, hvem som
høstet, notater og eventuelle arkivbilder. Registrer vekt i gram/kilo,
antall eller begge deler. Manglende mengder er ukjente, aldri null i
beregningene. Loggen kan filtreres på hage og år; summer vises separat
per vekst og hage, med dekning hvis ikke alle høstinger er veid eller telt.
Oppføringer kan redigeres eller slettes med versjonskontroll, uten å
slette arkivbildene. Høstinger er med i «Last ned oversikten» og lagres
i eksisterende private Azure Table, adskilt fra beholdning og oppgaver.

## Værloggen

`#vaer` viser lagrede døgnmålinger fra MET Frost. Valnesfjord (Fauske,
20 moh.) har temperatur og nedbør, Strøksnes–Hestvika (Sørfold, 27 moh.)
har nedbør, og Rv80 Nordvika (Fauske, 5 moh.) har temperatur. Dette er
målestasjoner, ikke sensorer i familiens hager. Manglende verdier vises
som manglende, aldri null. Nordvika-målinger merkes med METs kvalitet.

Den daglige GitHub-jobben `.github/workflows/weather.yml` kjører kl.
09:17 UTC (10:17 norsk vintertid, 11:17 sommertid; GitHub kan forsinke
kjøringen). Den henter de siste sju fullførte MET-døgnene, så senere
korreksjoner kan komme med. Manuell kjøring kan etterfylle 1–366 dager.
Enkelte målinger kan komme senere; de hentes igjen ved neste kjøring.

**Valgt begrensning:** GitHub kan deaktivere tidsstyrte jobber i et
offentlig repo etter 60 dager uten repoaktivitet. Ved varsel eller
utdatert værlogg må eieren aktivere jobben igjen i Actions. Det lages
ingen kunstige keepalive-commits. Azure Function Consumption er et
mulig senere alternativ, men er ikke opprettet.

Målingene ligger i den private Azure-tabellen `weather` i den
eksisterende lagringskontoen. Hver stasjon/dato/måling har én rad.
Omkjøring lager ikke duplikater; første råverdi og hentetid beholdes
når MET korrigerer siste verdi. Rådata, kvalitetskode, enhet,
referansetid, måleperiode, kilde-URL og stasjonsmetadata kan lastes ned
som JSON til grafer og illustrasjoner. Ingen AI-tjeneste brukes.
Historikken slettes ikke når siden viser en kortere periode.

Temperatur velges fra `min/max(air_temperature P1D)` med `PT18H`,
nedbør fra `sum(precipitation_amount P1D)` med `PT6H`. De er forskjellige
MET-måledøgn, ikke kalenderdøgn i Oslo. Tidene vises i norsk tid, og
alternative offsetter telles ikke dobbelt. Modellverdier, feilverdier
og urimelige verdier arkiveres med flagg, men brukes ikke i summer.
Korrigerte/interpolerte og usikre målinger merkes også i visningen.

`/api/weather` er et offentlig **leseendepunkt for værdata**. Bare dette
endepunktet er unntatt fra familiekravet; `/api/archive/*` er fortsatt
privat. Siden leser vår tabell, ikke Frost direkte. GitHub Pages viser
lenken til Azure-værloggen.

Jobben bruker secret `FROST_CLIENT_ID` og GitHub OIDC mot den dedikerte
identiteten `hage-2027-weather-job` i Norway East. Identiteten har
Storage Table Data Contributor bare på tabellen `weather`, ikke
bildearkivet. Federation gjelder bare `main` i dette repositoriet.
`AZURE_WEATHER_CLIENT_ID`, `AZURE_WEATHER_TENANT_ID` og
`AZURE_WEATHER_SUBSCRIPTION_ID` er GitHub-variabler. Ingen lagringsnøkkel
kopieres til GitHub. MET-data og vanlige offentlige GitHub-runnere er
gratis; tabellagring og operasjoner har en liten brukspris. Ingen ny
App Service, SQL-database eller betalt fast plan er opprettet.

Kilder: [Frost](https://frost.met.no/),
[måleperioder og kvalitetskoder](https://frost.met.no/dataclarifications.html),
[GitHub om deaktivering](https://docs.github.com/actions/using-workflows/disabling-and-enabling-a-workflow).

### Først og senere

**Årstidslinje** er synlig før innlogging på `#tidslinje`. Klikk en måned
i årsaksen eller velg den i månedsfeltet. Månedsvisningen har knapper for
sju-dagersperioder; «Zoom ut» går tilbake til måned/år og «Hele 2027»
nullstiller zoomen. Pilene bytter periode. På mobil rulles diagrammet
vannrett inni sitt eget felt. Januar–desember har egne foreløpige
forventninger fra sesongplanen, ikke oppdiktede observasjoner.

Etter innlogging vises familiens oppgaver og hagefilter. Hele
avhengighetsgrafen beregnes før filtrering, også når en forutsetning
hører til en annen hage. Årets milepæler viser både det grove
sesongvinduet og spennet til tidfestede oppgaver i fasen.

Oppgaver har planlagt start/slutt, valgfri varighet, faktisk oppstart
og fullføring, tidligste tillatte start og valg for fastlåst tidsrom
og bekreftede lokale forhold. Første tidfestede plan beholdes som
opprinnelig plan. Senere manuelle planendringer overskriver ikke den.
Gamle enkeltdatoer vises fortsatt; oppgaver uten dato forblir utidfestet.

Tre separate spor viser opprinnelig plan, oppdatert forventning og
registrerte faktiske datoer. Fullføring setter dagens norske dato når
familien selv krysser av og ikke har oppgitt en dato. Eldre fullførte
oppgaver får ingen oppdiktet ferdigdato. Faktiske datoer kan korrigeres.
«Startet i dag» registrerer oppstart uten å fullføre oppgaven.

Prognosen beregnes ved lasting/oppdatering og etter lagret fremdrift:
avhengige oppgaver kan flyttes tidligere eller senere med opprinnelig
planlagt mellomrom beholdt. Ikke-startede, passerte tidsrom forventes
tidligst fra i dag. Startede oppgavers faktiske oppstart flyttes aldri.
Fastlåste datoer står fast og viser advarsel ved konflikt. Væravhengige
oppgaver fremskyndes ikke før forholdene er bekreftet og respekterer
tidligste start. Uavklarte forutsetninger viser manglende tidfesting,
ikke falskt presise datoer. Prognosen er et anslag, ikke en værmelding
eller automatisk registrering. Den endrer ikke lagrede planer/fakta.
Prognoser utenfor 2027 vises med dato under diagrammet.

Seks foreslåtte faser: Frø og utstyr → Hva vil vi dyrke? →
Såing og forberedelser → Utplanting og stell → Høsting og bilder →
Hageboka. Grove måneder er
referanser, ikke faste sådatoer. Oppgaver har fase, sted, valgfri dato,
fleksibel periode, notater, bilder og eksplisitt ferdigstatus.

Velg andre oppgaver som forutsetninger for å vise «Venter på».
Selvreferanser og sirkler avvises. Ingen oppgaver fullføres automatisk,
heller ikke når en forutsetning blir ferdig. Familien kan bevisst markere
en oppgave ferdig selv om en forutsetning fortsatt står åpen.
Små startforslag fyller bare ut skjemaet; familien må selv lagre dem.
Ingen observasjoner, innkjøp eller beholdningsmengder er forhåndsregistrert.

### Det vi har

Registrer faktisk beholdning med kategori, sted, valgfri mengde/enhet,
notater og opptil 12 arkivbilder. Ukjent antall kan stå tomt.
Velg allerede opplastede bilder, eller bruk «Ta eller last opp bilde til
oppføringen», last opp, og **lagre oppføringen** for å feste bildene.
Filer som ble lastet opp, beholdes selv om oppføringen ikke lagres.

### Originalbilder

- 1–50 filer per omgang, 1 byte–250 MiB per fil.
- JPEG/JPG, PNG, WebP, HEIC/HEIF; RAW: CR2, CR3, NEF, ARW, DNG, RAF, ORF, RW2.
- Format/filnavn, oppgitt innholdstype og faktisk lagret størrelse valideres.
  Arkivet tolker ikke RAW-innhold eller garanterer at en feilmerket fil er en gyldig kamerafil.
- Originalfiler går direkte fra nettleseren til Blob Storage i 8 MiB-blokker.
  Hele originalen gjøres aldri om til base64 eller sendes gjennom API-et.
- Fremdrift og opptil tre forsøk per blokk. Hold siden åpen.
  Ingen gjenopptaking etter lukking/omlasting: last opp mislykkede filer på nytt.
  Tillatelsen varer 30 minutter; store/tregt opplastede filer kan kreve ny omgang.
- Små JPEG-forhåndsvisninger (maks. 640 piksler) lages lokalt når nettleseren
  kan dekode bildet. RAW og ofte HEIC beholder originalen med en ærlig
  plassholder. RAW+JPEG er to separate originaler; last opp JPEG-følgebildet
  i tillegg. Ingen skjult konvertering eller AI-behandling.
- Dato, sted, bildetekst, fotograf, favoritt og bokkandidat deles i skyen.
- «Legg til redigert versjon» laster opp en **ny**, lenket fil.
  Originalen overskrives aldri; dette er ikke en innebygd bilderedigerer.
- Bilder merkes enten **Dokumentarisk foto** eller **AI-illustrasjon**.
  AI-utdata er ikke dokumentasjon av noe som faktisk har skjedd.
- Galleri henter bare indeks og små forhåndsvisninger, ikke alle originalene.
  Oppdater ved utløpte forhåndsvisninger (15 minutter).
  Originalnedlasting får en privat leselenke som varer fem minutter.
  Ikke del slike lenker: de gir tilgang til den ene filen mens de er gyldige.
- Ingen sletting av arkivbilder er eksponert på nettstedet.

### Promptbibliotek

Tittel og prompt er tilstrekkelig. Eksakt prompttekst, inkludert linjeskift
og innledende/avsluttende mellomrom, bevares. Modell, stil, versjon,
bokkapittel, illustrasjonsbolk/årstid, status, kildenotater, referansefoto
og arkivert AI-utdata er valgfrie. Filtrer på bolk og status:
Idé / Klar til illustrering / Illustrert / Valgt til boken.

Lag, rediger, kopier til ny versjon eller slett med bekreftelse.
Eksporter først hvis en gammel versjon skal bevares; redigering beholder
ikke automatisk historikk. Sletting av prompt sletter aldri arkivbilder.
Den botaniske startmalen er bare en mal, ikke et generert bilde.

Ingen AI-kall, API-nøkler, modellkostnader eller bilderedigering er
integrert. Modellfeltet er fritt; registrer modellen dere faktisk bruker.
Samle prompter nå, gjør illustrasjonsarbeidet i bolker, bruk små utkast
først og høyoppløselige bilder først til de endelige valgene.
Vurder kvalitet, kildeformer og rettigheter før publisering.

## Lokal dagbok er fortsatt lokal

Sesongplanen og vedtatte vekster er uendret. Dagboken bruker fortsatt
localStorage med dato, sted og observasjon/beslutning/idé. Den flyttes
ikke til skyen, og notatene følger ikke automatisk til andre enheter
eller mellom Pages og Azure. Bruk dagbokens egen JSON-eksport/import.
Lokal lagring er verken kryptert eller en sikkerhetskopi.

## Arkitektur og tilgang

Vanilla JS ES-moduler i frontend. Node.js 22 managed Azure Functions API
under `/api/archive`; ingen ny App Service eller separat Function App.
Azure Static Web Apps **Free** bruker innebygd GitHub/Microsoft-innlogging
og egendefinert rolle `family` tildelt via invitasjoner.
Rollen kontrolleres både i SWA-ruter og i **hver** API-handler.
SWA setter det betrodde principal-headeret; direkte spoofede klientheadere
skal ikke brukes utenfor lokal testing. Skrivekall krever JSON og et
ikke-enkelt samme-origin-header; ingen offentlig API-CORS er åpnet.

Én StorageV2-konto, én privat container `archive` og én Table `photos`.
Tabellpartisjoner: `shared` (foto), `task`, `inventory`, `prompt`.
Tilfeldige servergenererte UUID-er bestemmer objektbaner, ikke filnavn.
Indeks leses med sider på inntil 60 rader; galleri/oversikter henter alle
indekssidene. Dette er egnet for et lite familierom, ikke tusenvis av
oppgaver eller en generell bildeplattform.

Serveren gir kortvarig `create/write` SAS bare til én **staging**-blob.
Etter størrelseskontroll kopieres originalen byte-for-byte inne i Azure
til en separat endelig blob med `If-None-Match:*`.
Staging-tillatelsen kan aldri overskrive den endelige originalen.
Indeksen blir synlig først etter bekreftet kopiering. Fullføring kan
forsøkes på nytt; mislykkede opplastinger vises ikke som lagret.
Små ufullførte indeksrader kan bli liggende; staging-blobs ryddes av
livssyklusregelen etter mer enn ett døgn (Azure kjører regelen periodisk).
Originaler slettes ikke automatisk. Nettverksavbrudd etter kopiering kan
etterlate en utilgjengelig original; administrativ opprydding må være
varsom og aldri slette familiens ferdige originaler.

Metadataendringer bruker Table ETag/optimistisk samtidighetskontroll.
Ved konflikt beholdes brukerens skjema; oppdater og rediger nyeste versjon,
ikke overskriv en annens endringer stille. Avhengighetsendringer i planen
serialiseres med en kort blob-lease slik at samtidige endringer ikke lager
en sirkel. En opptatt plan gir en prøv-igjen-melding.

Lagringsnøkkelen finnes bare i serverinnstillingen
`ARCHIVE_STORAGE_CONNECTION_STRING`. Aldri i frontend, repo eller
GitHub Actions-logg. CORS tillater bare Azure-nettstedets origin,
blob-tilgang krever fortsatt SAS. Offentlig blobtilgang er deaktivert
på kontonivå. HTTPS/TLS 1.2 brukes.

### Invitasjoner

Administrator bruker Azure Portal → Static Web App `hage-2027` →
Role management → Invite. Velg GitHub-handle eller den **faktiske**
Microsoft-kontoidentiteten, rolle `family` og riktig Azure-domene.
Del lenken privat; den må aksepteres av riktig konto før utløp.
Logg deretter ut/inn for nye roller. Free tillater inntil 25
inviterte brukere med egendefinerte roller. Vanlig innlogging alene
gir aldri arkivadgang. Familiens navn er ikke kontoidentiteter.

CLI-eksempel (erstatt handle med faktisk konto):

```powershell
az staticwebapp users invite -n hage-2027 -g hage-2027-rg `
  --authentication-provider GitHub --user-details ACTUAL_HANDLE `
  --roles family --domain agreeable-forest-041f30210.8.azurestaticapps.net `
  --invitation-expiration-in-hours 168
```

Invitasjonsoutput er sensitivt; ikke lim det i repo, offentlige issues
eller deploylogger. Administrator kan fjerne rollen i Role management.
Allerede utstedte fil-SAS kan leve til utløp etter tilbakekalling.
Innlogget testing for virkelige kontoer krever eierens egen innlogging;
passord skal ikke samles inn eller automatiseres.

#### Send invitasjonen på e-post

E-posttjenesten `hage-2027-email` og avsenderressursen
`hage-2027-invitations` ligger i samme ressursgruppe, med datalagring i
Europa. Det Azure-administrerte domenet har visningsnavnet **Hage 2027**.
Ingen fast månedsplan eller eget domene er nødvendig; utsending faktureres
per e-post og datamengde. Åpnings- og klikksporing er deaktivert.

Lag en privat JSON-fil **utenfor repositoriet** med en liste av objekter
med `name`, `email`, `provider` (`AAD` eller `GitHub`) og `userDetails`.
For Microsoft må `userDetails` være samme adresse som `email`; for GitHub
er det brukernavnet. Kjør lokalt etter `az login`, med Azure CLI sin
`communication`-utvidelse installert:

```powershell
pwsh -File .\scripts\invite-family.ps1 `
  -RecipientsFile C:\PRIVATE\recipients.json `
  -OutputFile C:\PRIVATE\invitations-new.json
```

Skriptet oppretter lenker med sju dagers frist, sender én e-post per
mottaker og lagrer lenke og utsendingsstatus privat. Nøkkelen brukes bare
i prosessmiljøet og legges ikke i resultatfilen eller nettsiden.
Resultatfilen må være ny. Ved feil: les eksisterende resultat før ny
utsending, slik at en uavklart utsending ikke blir sendt dobbelt.

`Succeeded` betyr at e-posttjenesten har tatt imot meldingen, ikke at
mottakeren har lest eller godtatt invitasjonen. Leveringsrapporter går
via Event Grid til den private Storage-køen `invitation-delivery` og
utløper etter sju dager. Rapporttypen er bare
`Microsoft.Communication.EmailDeliveryReportReceived`.
Bekreft `Delivered` der; akseptert familietilgang sjekkes separat med
`az staticwebapp users list`. Utløpsfristen gjelder lenken, ikke tilgangen
etter at invitasjonen er godtatt.

## Sikkerhetskopi og eksport

«Last ned oversikten» bevarer fotoopplysninger, koblinger,
plan/beholdning og eksakte prompter **uten** midlertidige adgangslenker.
Last ned originaler til en annen fysisk disk eller privat backupsted.
Manifestet er ikke en kopi av originalfilene og har foreløpig ingen
automatisk import i familierommet. Dagboken har separat eksport/import.

For større arkiver kan eieren bruke Azure Storage Explorer med egen
Azure-innlogging til å hente `archive/originals/`, `archive/previews/`
og eksportere Table `photos`. Behold UUID-banene sammen med manifestet.
Kontroller noen nedlastede originaler regelmessig.
**LRS er lokal redundans, ikke backup** mot sletting, konto-/nøkkeltap,
regiontap eller feilbruk. Ingen ubegrenset blobversjonering er aktivert.

## Ressurser og kostnad · 29. desember 2026

Alt er isolert i `hage-2027-rg`, eksisterende Visual Studio Enterprise
Subscription. Ingen kosmoholm-ressurser eller data er endret.
Storage-providerregistrering var nødvendig for å opprette lagringen.

| Ressurs | Faktisk valg | Kostnad |
| --- | --- | --- |
| Static Web App `hage-2027` | Free, Central US; managed API Node 22 | Innenfor Free-kvotene, ingen Standard-oppgradering |
| Storage `hage2027archive` | StorageV2, **Norway East**, **Standard_LRS**, **Hot** | Metered bytes, forespørsler og eventuell utgående trafikk |
| Container / Table | Privat `archive` / `photos` | Inngår i samme lagringskontos målte bruk |
| App Service, SQL, CDN, AI, overvåking | Ikke opprettet | Ingen nye slike tjenester |

Tidlig prisreferanse for Hot LRS i Norway East er omtrent
**USD 0,0216 per GB/måned**: 10 GB ≈ USD 0,22, 100 GB ≈ USD 2,16
bare for datalagring, før forespørsler, forhåndsvisninger, tabeller,
utgående trafikk, valuta og avgifter. Dette er et overslag, ikke en
prislås. Hver fil bruker blokkforespørsler, serverkopiering og metadata.
Microsoft-abonnementskreditt kan dekke bruk, men Storage er **ikke gratis**.
Følg Azure Cost Management, gjerne et lavt kostnadsvarsel for ressursgruppen.
Varsler er ikke et automatisk kostnadstak. Ingen betalt oppgradering er gjort.

Originaler lagres i Norge. Frontend distribueres globalt, mens innlogging
og managed API/metadataflyt også behandles i SWA-plattformen i Central US;
dette er ikke et løfte om at all behandling skjer i Norge.
Free-kvoter inkluderer begrensninger for frontend, båndbredde og API.
Store originaler omgår API-ets 30 MB/45 sekunders grense med direkte Blob-upload.

Kilder:
- https://learn.microsoft.com/en-us/azure/static-web-apps/authentication-authorization
- https://learn.microsoft.com/en-us/azure/static-web-apps/apis-overview
- https://learn.microsoft.com/en-us/azure/static-web-apps/quotas
- https://learn.microsoft.com/en-us/azure/static-web-apps/languages-runtimes
- https://azure.microsoft.com/en-us/pricing/details/storage/blobs/
- https://learn.microsoft.com/en-us/azure/storage/blobs/lifecycle-management-overview

## Utvikling, tester og publisering

Node.js 24 til frontend/test/build, Node.js 22 til managed API.
Frontend har ingen avhengigheter; API bruker Azure Blob/Table SDK.

```powershell
npm run check
npm test
npm run build
npm ci --prefix api
python -m http.server 8080 --directory dist --bind 127.0.0.1
```

Vanlig lokal HTTP-server viser offentlig side/Pages-fallback, ikke
familieinnlogging. Tester dekker autentisert handlerlogikk med isolert
lagring, tilgang, validering, ufullførte uploads, originalbevaring,
utvalg, konflikter, avhengigheter og prompttekst.

Den valgfrie live-testen `test/azure-store.test.js` kjøres bare når
serverinnstillingen er satt i miljøet. Den lager tydelig syntetiske
testdata, verifiserer privat SAS-upload, SHA-256-lik originalkopi, sky-
persistens, konflikter og oppgavelås, og rydder egne rader/blobs etterpå.
Ikke skriv tilkoblingsstrengen til skjerm eller en innjekket fil.

GitHub Actions tester/bygger og publiserer `dist` til Pages og Azure
på push til `main`. Azure bygger også `api` og bruker hemmeligheten
`AZURE_STATIC_WEB_APPS_API_TOKEN`. `skip_app_build` brukes bare for
det ferdigbygde statiske nettstedet; API-et bygges av deploy-handlingen.
Livssykluspolicyen finnes i `scripts/storage-lifecycle.json`.
Ingen private filer kopieres inn i `dist`.
