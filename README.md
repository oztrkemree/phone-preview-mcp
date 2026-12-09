<p align="center"><img src="docs/icon.png" width="72" alt=""></p>

<h1 align="center">phone-preview</h1>

<p align="center">See the screens your AI agent designs on your real phone.<br>Every screen gets a QR code for your mockups, and phones reload by themselves.</p>

<p align="center"><img src="docs/phone.png" width="280" alt="A demo screen shown full screen on an iPhone"></p>

Designing mobile screens with an agent usually ends with a picture of a phone on a laptop. Fonts, tap targets, the notch and the home bar only look right on the device in your hand. phone-preview puts the screen there:

1. You scan one QR code with your phone, once.
2. The agent designs a screen and sends it.
3. The phone shows it full screen. Every later change shows up by itself, with no tapping.

Each screen also gets its own address and QR code. Put them under the phone frames of a mockup, and anyone in the room can scan the exact screen they want to try.

No app to install and no dependencies. Works with any phone on the same Wi-Fi: iPhone, Android or tablet.

## Install

You need Node.js 18 or newer.

**Claude Code plugin** (recommended: adds the MCP server, a `/phone` command and a skill that makes the agent send screens without being asked)

```
/plugin install phone-preview --marketplace oztrkemree/phone-preview-mcp
```

On older Claude Code versions:

```
/plugin marketplace add oztrkemree/phone-preview-mcp
/plugin install phone-preview@phone-preview
```

**Just the MCP server, for Claude Code**

```bash
claude mcp add phone-preview -- npx -y github:oztrkemree/phone-preview-mcp
```

**Claude Desktop, Cursor and other MCP clients**: add this to the client's MCP config:

```json
{
  "mcpServers": {
    "phone-preview": {
      "command": "npx",
      "args": ["-y", "github:oztrkemree/phone-preview-mcp"]
    }
  }
}
```

## Connect your phone

Open **http://localhost:7777** on your computer while an agent session is running. You get this page:

<p align="center"><img src="docs/desk.jpg" width="640" alt="The computer page: a big QR code to pair a phone, and every screen in a phone frame with its own QR code"></p>

Scan the big QR code with a phone on the same Wi-Fi. For full screen without browser bars, add it to the home screen once:

- **iPhone**: Safari > Share > Add to Home Screen, then open **Live Preview** from the home screen.
- **Android**: Chrome > menu > Add to Home screen.

The address uses your computer's name (for example `http://your-mac.local:7777`), so it keeps working when the Wi-Fi hands out a new IP. The page reconnects by itself after the phone sleeps or the agent restarts.

## Use it

Talk to your agent the way you normally would:

> Design the onboarding flow for a running app and send each screen to my phone.

> Make the button bigger.

> Make a mockup page with all three screens side by side, with a QR under each.

> /phone ~/Designs/checkout.png

| On the phone, open | It shows |
|---|---|
| The big QR, `http://your-mac.local:7777/` | Always the latest screen sent |
| A screen's QR, `http://your-mac.local:7777/s/checkout/` | Only that screen, updated whenever it changes |

## Tools

| Tool | What it does |
|---|---|
| `send_to_phone` | Shows a screen on connected phones. Takes `html` (a full HTML page) or `file` (an HTML file, with its folder served so relative images, fonts and CSS work, or an image: PNG, JPG, WebP, GIF, SVG), and a `name` per screen or state. Answers with the phones it reloaded (model, viewport size, pixel ratio), the screen's address and an inline SVG QR code for it. |
| `phone_status` | Lists connected phones and sent screens, and gives the address and a QR code to connect. Agents call it to size the design for the real device. |

Screens stay on the server while it runs, so a phone that connects later sees them straight away.

## Good to know

- **Same network.** The phone and the computer must be on the same Wi-Fi. Guest networks often block devices from seeing each other.
- **Who can see it.** Anyone on that Wi-Fi who knows the address can open the preview. When you send an HTML file, its folder is served too (so relative images work): keep designs in their own folder, not on your Desktop. Images are sent inline and expose nothing else. Don't send secrets, and don't run it on a public network.
- **Buttons inside mockups.** A page hosted elsewhere (such as a Claude artifact) usually cannot talk to your computer, so the QR codes are the way from a mockup to the phone.
- **Several agent sessions.** All of them share one server: the first one owns the port, the others hand their screens to it, and if the owner quits another takes over.
- **Port.** Default is `7777`. Change it with the `PHONE_PREVIEW_PORT` environment variable.
- **Scroll position** is kept when a screen reloads, so you can iterate on the bottom of a long page.
- **It's a preview of HTML.** If your product is native or built in a game engine, rendering may differ slightly from the shipped app.

## Development

```bash
npm test
```

The test starts two server processes the way two agent sessions would, connects fake phones and checks per-screen reloads, the QR encoder, file serving, path safety and takeover. The QR encoder (`qr.mjs`) is written from the spec; its output was checked against the macOS QR reader.

## License

MIT
