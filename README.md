# Hage 2027

En vekstsesong i nord. En enkel norsk nettside for sesongplan, vedtatte
vekster og en privat, lokal hagedagbok.

## Første versjon

- Rolig sesongoversikt, tilpasset at dyrkingsdatoer må vurderes lokalt.
- Bare vedtatte vekster: to squashplanter, 2,5 kg Mandel og gulrøtter.
- Dagbok med dato, sted og skille mellom observasjon, beslutning og idé.
- Lokal lagring, JSON-eksport og import som bevarer eksisterende notater.
- Mobilvennlig side uten eksterne fonter, analyseverktøy eller avhengigheter.

Nettsiden og kildekoden er offentlige. Det opprinnelige håndoverdokumentet,
familieopplysninger, bilder og dagboknotater legges ikke i repositoriet.
Notater lagres i nettleserens localStorage, ikke på GitHub. De følger ikke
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
4. Hvis automatisk synkronisering eller påminnelser blir nødvendig,
   velg innlogging og separat lagring først. GitHub Pages alene har
   ingen backend eller påminnelsestjeneste.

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

## Publisering

GitHub Actions tester og bygger siden og publiserer `dist` til GitHub
Pages ved push til `main`. Pages skal ha GitHub Actions som kilde.
Alle ressurslenker er relative, så siden fungerer på en prosjektadresse:
https://ragnhild.github.io/hage-2027/

Ingen egendefinert domene eller betalt tjeneste er nødvendig. Statiske
planoppdateringer gjøres i `content.js`; dette endrer ikke lokale notater.
