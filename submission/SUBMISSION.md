# ChatGPT app directory — submission sheet

**Status:** published. Listing: https://chatgpt.com/plugins/plugin_asdk_app_6a7b9a597ef48191a3c6d05168fcd8fd

Values for every field in the submission form, kept current for the next update. Upload `chatgpt-app-submission.json` from this folder where the form asks for it; the icons are in `../assets/`.

## Plugin Info

| Field | Value |
|---|---|
| Submission JSON | `submission/chatgpt-app-submission.json` |
| Directory icon | `assets/icon-512.png` (512×512, min required 256) |
| Composer icon | `assets/icon-128.png` (128×128, min required 48) |
| Name | `EZFlow Pro` |
| Version | `1.2.0` (matches the live MCP server version) |
| Subtitle (≤30 chars) | `Create estimates and invoices` |
| Category | Business |

## Description

> EZFlow Pro connects your contracting business to ChatGPT. Ask about your customers, jobs, schedule, and money — outstanding invoices, overdue balances, win rates — and create estimates and invoices as drafts. Every document created in chat stays a draft until you review and send it from EZFlow Pro, so nothing reaches a customer without your sign-off. New here? Try the built-in demo workspace — no account needed.

## Developer Identity

Select the verified business identity in the form (must match the verified legal business name). The plugin author shown publicly should be the company, not a personal name.

## URLs

| Field | Value |
|---|---|
| Website | `https://ezflowpro.com` |
| Customer support | `https://ezflowpro.com/support` |
| Privacy policy | `https://ezflowpro.com/privacy` |
| Terms of service | `https://ezflowpro.com/terms` |
| MCP endpoint | `https://mcp.ezflowpro.com` (OAuth; metadata at `/.well-known/oauth-protected-resource`) |

All four site URLs verified returning 200 on 2026-12-08.

## Demo Recording

Record in ChatGPT Developer Mode, covering web + iOS + Android. Shot list:

1. Add the connector (`https://mcp.ezflowpro.com`) in Developer Mode.
2. The authorization screen showing both choices: **Try the demo** and **Log in to EZFlow Pro**.
3. Demo path: "Show me my customers" and "How many estimates do I have?" against sample data.
4. Real login path: consent screen with capability choices, then "Give me a business snapshot."
5. "Create an estimate for [customer] for [work]" → approve details → draft created.
6. Switch to the EZFlow Pro app/site: the new estimate visible with **Draft** status.
7. Ask to send it → assistant explains sending happens in EZFlow Pro (shows the safety model).
8. Repeat step 3–5 briefly in the ChatGPT iOS and Android apps.

Upload the video and paste its URL in the form. The current recording is at `https://ezflowpro.com/video/sample/test/forchatgpt.mp4`.

## Commerce & Purchasing

- The plugin sells nothing inside ChatGPT.
- No digital goods (no subscriptions, in-app purchases, or digital content) are offered through the plugin.
- The plugin does **not** direct users out of ChatGPT to make purchases — links open the user's own workspace documents in EZFlow Pro. Leave the purchase-link checkbox **unchecked**.

## Notes for review

- Demo mode gives reviewers instant read-only access to a sample workspace (expires after 5 days) — no credentials needed.
- All write tools require explicit in-conversation user approval, and estimate/invoice writes always produce drafts; the connector has no send, delete, or payment capability at all.
