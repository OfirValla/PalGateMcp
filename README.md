# PalGate MCP

An MCP server on Firebase Cloud Functions. It lets Grok, including Grok in a Tesla, open a PalGate gate by voice.

```
You (voice) → Grok → custom MCP connector → this Cloud Function → PalGate API → gate
```

## Tools

| Tool | What it does |
|---|---|
| `ping` | Returns "pong" and the server time |
| `list_gates` | Lists the configured gates (the first is the default) |
| `open_gate` | Opens a gate, by name or alias, or the default one |

## How it talks to PalGate

The function joins your PalGate account as a **linked device**, the same way the app links a second phone, so your phone stays logged in.
Each request carries a fresh `X-Bt-Token` derived from the linked device's session token. Tokens are valid for about 5 s.
Both the token algorithm and the API are unofficial and reverse-engineered:
- token: [pylgate](https://github.com/DonutByte/pylgate) (GPLv3)
- API: [ha-palgate](https://github.com/doron1/ha-palgate)

They may break when PalGate updates its app.

An account has two linked-device slots, primary and secondary. Linking into a slot that is in use replaces the device already there.

## Setup

Requirements: Node.js 24, the Firebase CLI, a Firebase project on the Blaze plan, and a Grok account.

```bash
cd functions
npm install
npm test                 # token generator vs. pylgate reference, config parsing
```

### 1. Link PalGate

```bash
npm run link             # from functions/
```

A QR code appears in the terminal; it is also saved as `palgate-link-qr.local.png` in the project root.
In the PalGate app go to **menu → Linked Devices → Link a Device** and scan it.
The script checks the token, fetches your gates and writes `palgate-config.local.json` in the project root:

```json
{
  "phoneNumber": "9725XXXXXXXX",
  "sessionToken": "<32 hex chars>",
  "tokenType": 1,
  "gates": [
    { "name": "Home gate", "deviceId": "...", "outputNum": 1, "aliases": ["שער", "home"] }
  ]
}
```

You can edit `name`, order, and `aliases`. The first gate is the default; aliases help Grok match what you say.
That file holds your session token, so keep it private; git ignores it.

Optional check from your PC. This **really opens the gate**:

```bash
npm run open-gate                 # default gate
npm run open-gate -- "parking"    # by name or alias
```

### 2. Store secrets and deploy (from the project root)

```bash
firebase functions:secrets:set PALGATE_CONFIG --data-file palgate-config.local.json
firebase functions:secrets:set MCP_API_KEY --data-file mcp-api-key.local   # already done once
firebase deploy --only functions
```

After editing the config, run the `PALGATE_CONFIG` command again, then redeploy.

### 3. Connect Grok

At grok.com/connectors → **New Connector** → **Custom**, enter `https://europe-west1-pal-gate-mcp.cloudfunctions.net/palgateMcp`, then give it the key in one of these ways:
- header `x-api-key: <key>`
- `Authorization: Bearer <key>`
- if the form only takes a URL, append the key as `/<key>`

The key is in `mcp-api-key.local`.

Test in the Grok phone app first, then in the car: "open the gate".

### Logs

```bash
firebase functions:log
```

Every request is logged with its MCP method, HTTP status, time taken and user agent. Grok shows up as `grok-connectors-manager`.
`initialize` also logs the client's protocol version and name.
Gate openings and failures are logged as `open_gate: …`. Tokens are never logged.

## Local development

```bash
npm run serve            # emulator at http://127.0.0.1:5001/demo-palgate/europe-west1/palgateMcp
```

`functions/.secret.local` supplies a test `MCP_API_KEY` and a **fake** `PALGATE_CONFIG` to the emulator, so `open_gate` there gets an auth error from PalGate.
Try it with MCP Inspector (`npx @modelcontextprotocol/inspector`): choose Streamable HTTP and add header `x-api-key: local-test-key-123`.

## Security notes

- Anyone with the URL and key can open your gate. Keep `mcp-api-key.local` secret and rotate the key if it leaks: set the secret again, redeploy, and update Grok.
- To revoke the function's PalGate access, remove it under Linked Devices in the PalGate app.
- `maxInstances: 2` caps cost and abuse.
