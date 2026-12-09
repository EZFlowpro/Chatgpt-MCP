# Connecting EZFlow Pro to ChatGPT

**Server:** `https://mcp.ezflowpro.com`

## From the ChatGPT app directory

1. Open the [EZFlow Pro app listing](https://chatgpt.com/plugins/plugin_asdk_app_6a7b9a597ef48191a3c6d05168fcd8fd) and choose **Connect**.
2. ChatGPT opens the EZFlow Pro authorization page. Pick one:
   - **Try the demo**: enter your email, type the code we send, and explore a read-only sample workspace. No account needed. Demo access ends after 5 days.
   - **Log in to EZFlow Pro**: sign in with your EZFlow Pro email and password, then choose which areas of your workspace ChatGPT may use.
3. Back in ChatGPT, mention EZFlow Pro in a message, or pick it from the tools menu, and ask your question.

## With a custom connector (Developer Mode)

Use this to test a workspace before or alongside the directory listing.

1. ChatGPT → **Settings → Apps & Connectors → Advanced** → turn on **Developer Mode**.
2. **Create** a connector. Name: `EZFlow Pro`. MCP server URL: `https://mcp.ezflowpro.com`. Authentication: **OAuth**.
3. ChatGPT reads the OAuth settings from `https://mcp.ezflowpro.com/.well-known/oauth-protected-resource`; nothing else needs to be entered.
4. Finish the same authorization page as above.

## Choosing what ChatGPT can reach

On the consent page each area can be switched on or off:

| Area | Covers |
|---|---|
| Customers | Search, view, add and update customers |
| Estimates | Counts, totals, search, view, draft estimates |
| Invoices | Counts, balances, search, view, draft invoices |
| Projects | Search, view, create and update projects |
| Dashboard & accounting | Business snapshot, profit and loss, job-cost expenses |
| Crew & dispatch | Crew roster, live dispatch state, scheduled jobs |
| Referrals & marketing | Referral programs and partners, email and social drafts |
| Website development | Website and sales-funnel projects |
| Notifications | List and clear workspace notifications |

To change the areas later, disconnect EZFlow Pro in ChatGPT and connect again.

## Disconnecting

ChatGPT → **Settings → Apps & Connectors** → EZFlow Pro → **Disconnect**. ChatGPT's access to the workspace ends right away.

## Verification checklist

**Demo**
- [ ] "Show me my customers" lists sample customers with an exact total.
- [ ] "How many estimates do I have?" returns exact sample counts.
- [ ] "Create an estimate for John Smith" is declined: the demo is read-only.

**Your workspace**
- [ ] "Give me a business snapshot" matches the EZFlow Pro dashboard.
- [ ] "Which invoices are overdue?" matches the Invoices screen.
- [ ] "Draft an estimate for <customer> for <work>" shows the proposal first, then saves it as a **Draft** in EZFlow Pro → Estimates.
- [ ] "Send that estimate to the customer" is declined: sending happens only in EZFlow Pro.
- [ ] An area you switched off on the consent page is unavailable in chat.
- [ ] After disconnecting, ChatGPT can no longer read the workspace.
