---
description: Send the screen you are working on to my phone, or show how to connect one
argument-hint: "[screen name or file]"
---

Use the phone-preview tools.

- If $ARGUMENTS names a file, send it with `send_to_phone` (`file`).
- Otherwise send the mobile screen or screens we are working on in this conversation, each with its own `name`. If there is none yet, call `phone_status` instead.
- Answer in two or three lines: what was sent, which phones reloaded, and the screen's address. If no phone is connected, say how to connect it (scan the QR from `phone_status`, or open http://localhost:7777/desk on this computer and scan the big QR).
- If the phone-preview tools are not available, say the server is not installed and give: `/plugin install phone-preview --marketplace oztrkemree/phone-preview-mcp`
