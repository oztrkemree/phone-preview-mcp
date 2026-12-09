---
name: phone-preview
description: Put mobile screens on the user's real phone while designing them. Use whenever you design, mock up or change a mobile app screen, a mobile web page or a mockup page with phone frames, and when the user says "send it to my phone", "show it on my phone", "telefona at", "preview on device" or asks how to connect a phone.
---

# Phone preview

The `phone-preview` MCP server shows screens on real phones on the same Wi-Fi. Phones reload by themselves.

## When you design a mobile screen

1. Call `phone_status` once at the start. If a phone is connected, size the design for its viewport (for example 390x844 at 3x).
2. Build each screen as its own full HTML page: no phone frame, widths in % or vw, `env(safe-area-inset-top)` and `env(safe-area-inset-bottom)` padding, a solid background on `<html>`.
3. Send each screen or state with `send_to_phone`, giving it a short `name` such as `profile-new` or `checkout-error`. Send again with the same name after every change: the phone updates in place. Do this without being asked; the user installed this to see changes on the phone.
4. If you also make a mockup or design page for people (phone frames side by side, an artifact, a design review), put the QR code that `send_to_phone` returned under each phone frame with the line "Scan to view on your phone". Each QR opens that exact screen.

## When no phone is connected

Tell the user in one short line how to connect: scan the QR code from `phone_status` (or open `http://localhost:7777/desk` on the computer and scan the big one) with a phone on the same Wi-Fi, then Share > Add to Home Screen for full screen.

## When the tools are missing

If `send_to_phone` is not available, the MCP server is not running. Tell the user to install it with one of these and restart the session:

- Claude Code plugin: `/plugin install phone-preview --marketplace oztrkemree/phone-preview-mcp`
- Plain MCP: `claude mcp add phone-preview -- npx -y github:oztrkemree/phone-preview-mcp`

It needs Node.js 18 or newer.

## Limits

- The phone and the computer must share a Wi-Fi network; guest networks often block this.
- Anyone on that Wi-Fi with the address can see the preview. Do not send secrets.
- Sending an HTML file serves its whole folder; keep designs in their own folder. Images are sent inline.
