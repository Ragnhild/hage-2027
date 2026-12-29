import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/invite-family.ps1", import.meta.url));
const available = spawnSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", "exit 0"]).status === 0;
const quote = value => `'${value.replaceAll("'", "''")}'`;
const microsoft = { name: "Test person", provider: "AAD", userDetails: "person@example.com", email: "person@example.com" };

function run(t, recipients, { failure = false, existing = false } = {}) {
  const folder = mkdtempSync(join(tmpdir(), "hage-invitation-test-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const input = join(folder, "recipients.json");
  const output = join(folder, "invitations.json");
  const calls = join(folder, "calls.json");
  writeFileSync(input, JSON.stringify(recipients));
  if (existing) writeFileSync(output, "[]");
  const command = `
$ErrorActionPreference = 'Stop'
$global:invitationCalls = [Collections.Generic.List[object]]::new()
$env:AZURE_COMMUNICATION_CONNECTION_STRING = 'previous-test-connection'
function global:az {
  $global:LASTEXITCODE = 0
  $global:invitationCalls.Add([ordered]@{ arguments = @($args); connection = $env:AZURE_COMMUNICATION_CONNECTION_STRING })
  if ($args[0] -eq 'communication' -and $args[1] -eq 'list-key') {
    return '{"primaryConnectionString":"private-test-key"}'
  }
  if ($args[0] -eq 'communication' -and $args[1] -eq 'email' -and $args[2] -eq 'domain') {
    return '{"mailFromSenderDomain":"example.invalid"}'
  }
  if ($args[0] -eq 'staticwebapp') {
    return '{"invitationUrl":"https://example.invalid/private-invitation","expiresOn":"2027-01-05T12:00:00Z"}'
  }
  if ($args[0] -eq 'communication' -and $args[2] -eq 'send') {
    ${failure ? "$global:LASTEXITCODE = 1; return" : `return '{"status":"Succeeded","id":"test-message"}'`}
  }
  throw 'Unexpected Azure command'
}
$code = 0
try { & ${quote(script)} -RecipientsFile ${quote(input)} -OutputFile ${quote(output)} }
catch { $code = 1; Write-Output $_.Exception.Message }
finally {
  ConvertTo-Json -InputObject @{calls=$global:invitationCalls; restored=$env:AZURE_COMMUNICATION_CONNECTION_STRING} -Depth 10 |
    Set-Content -LiteralPath ${quote(calls)} -Encoding utf8
}
exit $code
`;
  const result = spawnSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", command], { encoding: "utf8" });
  const captured = JSON.parse(readFileSync(calls, "utf8").replace(/^\uFEFF/, ""));
  return { ...result, ...captured, output };
}

test("invitation creation sends individual account-bound family links and retains private results without keys",
  { skip: !available }, t => {
    const github = { name: "Another test person", provider: "GitHub", userDetails: "test-handle", email: "other@example.com" };
    const result = run(t, [microsoft, github]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const argument = (call, flag) => call.arguments[call.arguments.indexOf(flag) + 1];
    const invitations = result.calls.filter(call => call.arguments[0] === "staticwebapp");
    assert.equal(invitations.length, 2);
    for (const [index, person] of [microsoft, github].entries()) {
      assert.equal(argument(invitations[index], "--authentication-provider"), person.provider);
      assert.equal(argument(invitations[index], "--user-details"), person.userDetails);
      assert.equal(argument(invitations[index], "--roles"), "family");
      assert.equal(argument(invitations[index], "--invitation-expiration-in-hours"), "168");
    }
    const sends = result.calls.filter(call => call.arguments[2] === "send");
    assert.equal(sends.length, 2);
    for (const [index, person] of [microsoft, github].entries()) {
      assert.equal(argument(sends[index], "--to"), person.email);
      assert.equal(argument(sends[index], "--disable-tracking"), "true");
      assert.ok(argument(sends[index], "--text").includes(person.userDetails));
      assert.ok(argument(sends[index], "--text").includes("https://example.invalid/private-invitation"));
      assert.equal(sends[index].connection, "private-test-key");
    }
    const output = readFileSync(result.output, "utf8").replace(/^\uFEFF/, "");
    assert.ok(!output.includes("private-test-key"));
    assert.ok(!result.stdout.includes("private-invitation"));
    assert.deepEqual(JSON.parse(output).map(item => item.emailStatus), ["Succeeded", "Succeeded"]);
    assert.equal(result.restored, "previous-test-connection");
  });

test("invitation script rejects mismatched Microsoft identity and duplicate output before Azure calls",
  { skip: !available }, t => {
    const mismatch = run(t, [{ ...microsoft, userDetails: "different@example.com" }]);
    assert.equal(mismatch.status, 1);
    assert.equal(mismatch.calls.length, 0);
    const duplicate = run(t, [microsoft], { existing: true });
    assert.equal(duplicate.status, 1);
    assert.equal(duplicate.calls.length, 0);
  });

test("unconfirmed mail retains its invitation and is never automatically retried",
  { skip: !available }, t => {
    const result = run(t, [microsoft], { failure: true });
    assert.equal(result.status, 1);
    assert.equal(result.calls.filter(call => call.arguments[2] === "send").length, 1);
    const output = JSON.parse(readFileSync(result.output, "utf8").replace(/^\uFEFF/, ""));
    const record = Array.isArray(output) ? output[0] : output;
    assert.equal(record.emailStatus, "Unconfirmed");
    assert.equal(record.invitationUrl, "https://example.invalid/private-invitation");
    assert.equal(result.restored, "previous-test-connection");
  });
