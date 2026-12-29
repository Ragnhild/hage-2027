param(
    [Parameter(Mandatory)][string] $RecipientsFile,
    [Parameter(Mandatory)][string] $OutputFile
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
foreach ($path in @($RecipientsFile, $OutputFile)) {
    $full = [IO.Path]::GetFullPath($path)
    if ($full.StartsWith("$root$([IO.Path]::DirectorySeparatorChar)", [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Mottakere og invitasjoner må ligge utenfor det offentlige repositoriet.'
    }
}
$recipients = @(Get-Content -LiteralPath $RecipientsFile -Raw -Encoding utf8 | ConvertFrom-Json)
if (!$recipients.Count -or $recipients.Count -gt 25) { throw 'Oppgi mellom 1 og 25 mottakere.' }
foreach ($person in $recipients) {
    if (!$person.name -or $person.name -match '[\r\n]' -or
        $person.provider -notin @('AAD', 'GitHub') -or !$person.userDetails) {
        throw 'Hver mottaker må ha name, provider (AAD/GitHub), userDetails og email.'
    }
    $address = [Net.Mail.MailAddress]::new($person.email)
    if ($address.Address -cne $person.email -or $person.email -match '[\r\n]') {
        throw 'Oppgi en ren e-postadresse uten visningsnavn.'
    }
    if ($person.provider -eq 'AAD' -and $person.userDetails -cne $person.email) {
        throw 'Microsoft-invitasjonen må bruke samme adresse som e-posten.'
    }
    if ($person.provider -eq 'GitHub' -and $person.userDetails -notmatch '^[A-Za-z0-9][A-Za-z0-9-]{0,38}$') {
        throw 'Ugyldig GitHub-brukernavn.'
    }
}

function Invoke-Azure {
    param([string[]] $Arguments)
    $result = & az @Arguments --only-show-errors --output json
    if ($LASTEXITCODE -ne 0) { throw 'Azure-kommandoen feilet. Sjekk privat resultatfil før du prøver igjen.' }
    return ($result -join "`n" | ConvertFrom-Json)
}
function Save-Results {
    $results | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $OutputFile -Encoding utf8
}

if (Test-Path -LiteralPath $OutputFile) {
    throw 'Resultatfilen finnes allerede. Bruk et nytt filnavn for å unngå utilsiktet dobbeltutsending.'
}
$group = 'hage-2027-rg'
$hostName = 'agreeable-forest-041f30210.8.azurestaticapps.net'
$domain = Invoke-Azure -Arguments @('communication', 'email', 'domain', 'show',
    '--domain-name', 'AzureManagedDomain', '--email-service-name', 'hage-2027-email', '-g', $group)
$keys = Invoke-Azure -Arguments @('communication', 'list-key', '-n', 'hage-2027-invitations', '-g', $group)
$previousConnection = $env:AZURE_COMMUNICATION_CONNECTION_STRING
$results = [Collections.Generic.List[object]]::new()
try {
    $env:AZURE_COMMUNICATION_CONNECTION_STRING = $keys.primaryConnectionString
    foreach ($person in $recipients) {
        $invite = Invoke-Azure -Arguments @('staticwebapp', 'users', 'invite', '-n', 'hage-2027', '-g', $group,
            '--authentication-provider', $person.provider, '--user-details', $person.userDetails,
            '--roles', 'family', '--domain', $hostName, '--invitation-expiration-in-hours', '168')
        $entry = [ordered]@{
            name = $person.name
            invitationUrl = $invite.invitationUrl
            expiresOn = $invite.expiresOn
            emailStatus = 'NotSent'
            messageId = $null
        }
        $results.Add($entry)
        Save-Results
        $expires = [DateTimeOffset]::Parse($invite.expiresOn).ToLocalTime().ToString(
            "d. MMMM yyyy 'kl.' HH:mm", [Globalization.CultureInfo]::GetCultureInfo('nb-NO'))
        $signIn = if ($person.provider -eq 'AAD') {
            @"
Logg inn med Microsoft-kontoen som bruker $($person.userDetails). Det er ikke nødvendig å ha en Hotmail-adresse.

Hvis adressen din ikke er knyttet til en Microsoft-konto, kan du opprette en gratis på https://signup.live.com/ med e-postadressen du allerede bruker. Bruk samme adresse som denne invitasjonen er sendt til.
"@
        } else {
            "Logg inn med GitHub-brukeren $($person.userDetails)."
        }
        $body = @"
Hei $($person.name)!

Her er invitasjonen din til familierommet på Hage 2027. Der kan vi laste opp bilder og dele oppgaver, frø og utstyr.

Åpne denne personlige lenken først:
$($invite.invitationUrl)

$signIn

Godta invitasjonen. Åpne deretter familierommet her:
https://$hostName/#familierom

Hvis siden sier at du er innlogget uten tilgang, logg ut og inn igjen med samme konto. Ta kontakt med Ragnhild hvis det fortsatt ikke virker.

Invitasjonslenken kan brukes fram til $expires. Når invitasjonen er godtatt, beholdes tilgangen også etter denne datoen. Lenken er personlig og skal ikke videresendes.

Hilsen Hage 2027
"@
        try {
            $entry.emailStatus = 'Sending'
            Save-Results
            $sent = Invoke-Azure -Arguments @('communication', 'email', 'send', '--sender',
                "DoNotReply@$($domain.mailFromSenderDomain)", '--to', $person.email,
                '--subject', 'Invitasjon til Hage 2027', '--text', $body, '--disable-tracking', 'true')
            $entry.emailStatus = $sent.status
            if ($sent.PSObject.Properties['id']) { $entry.messageId = $sent.id }
            if ($sent.status -ne 'Succeeded') { throw 'E-posttjenesten bekreftet ikke utsendingen.' }
        } catch {
            $entry.emailStatus = 'Unconfirmed'
            throw
        } finally {
            Save-Results
        }
        Write-Output "$($person.name): e-posttjenesten har bekreftet utsendingen."
    }
} finally {
    $env:AZURE_COMMUNICATION_CONNECTION_STRING = $previousConnection
}
