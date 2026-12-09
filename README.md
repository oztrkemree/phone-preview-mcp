<p align="center"><img src="docs/icon.png" width="72" alt=""></p>

<h1 align="center">phone-preview-mcp</h1>

<p align="center">See the screen your AI agent just designed on your real phone.<br>One tool call, and the phone reloads by itself.</p>

<p align="center"><img src="docs/phone.png" width="300" alt="A demo screen shown full screen on an iPhone"></p>

Designing mobile screens with an agent usually ends with a picture of a phone on a laptop. Fonts, tap targets, the notch and the home bar only look right on the device in your hand. This MCP server puts the screen there:

1. You open one address on your phone, once.
2. The agent designs a screen and calls `send_to_phone`.
3. The phone reloads and shows it full screen. Every later change shows up the same way, with no tapping.

No app to install and no dependencies. It works with any phone on the same Wi-Fi: iPhone, Android or tablet.

## Install

You need Node.js 18 or newer.

**Claude Code**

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

Ask your agent for the phone status, or just send a screen. It answers with the address, for example `http://your-mac.local:7777`. Open it on a phone on the same Wi-Fi.

For full screen without browser bars, add it to the home screen once:

- **iPhone**: Safari > Share > Add to Home Screen, then open **Live Preview** from the home screen.
- **Android**: Chrome > menu > Add to Home screen.

The page reconnects by itself after the phone sleeps or the agent restarts.

## Use it

Talk to your agent the way you normally would:

> Design an onboarding screen for a running app and send it to my phone.

> Make the button bigger and send it again.

> Send `~/Designs/checkout.png` to my phone.

## Tools

| Tool | What it does |
|---|---|
| `send_to_phone` | Shows a screen on every connected phone. Takes `html` (a full HTML page) or `file` (an HTML file, with its folder served so relative images, fonts and CSS work, or an image: PNG, JPG, WebP, GIF, SVG). Answers with each phone's model, CSS viewport size and pixel ratio. |
| `phone_status` | Lists connected phones and the address to open. Agents call it to size the design for the real device. |

The last screen stays on the server, so a phone that connects later sees it straight away.

## Good to know

- **Same network.** The phone and the computer must be on the same Wi-Fi. Guest networks often block devices from seeing each other.
- **Who can see it.** Anyone on that Wi-Fi who knows the address can open the preview. When you send an HTML file, its folder is served too (so relative images work): keep designs in their own folder, not on your Desktop. Images are sent inline and expose nothing else. Don't send secrets, and don't run it on a public network.
- **Several agent sessions.** All of them share one server: the first one owns the port, the others hand their screens to it, and if the owner quits another takes over.
- **Port.** Default is `7777`. Change it with the `PHONE_PREVIEW_PORT` environment variable.
- **Scroll position** is kept when a screen reloads, so you can iterate on the bottom of a long page.
- **It's a preview of HTML.** If your product is native or built in a game engine, rendering may differ slightly from the shipped app.

## Development

```bash
npm test
```

The test starts two server processes the way two agent sessions would, connects a fake phone and checks reloads, file serving, path safety and takeover.

## License

MIT
