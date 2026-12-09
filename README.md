<div align="center">

<img src="assets/icon-512.png" alt="EZFlow Pro" width="140" />

# EZFlow Pro for ChatGPT

**Run your contracting business from a ChatGPT conversation: customers, estimates, invoices, jobs, crew and money, with every write kept under your approval.**

[![ChatGPT app](https://img.shields.io/badge/ChatGPT_app-published-10A37F?style=for-the-badge)](https://chatgpt.com/plugins/plugin_asdk_app_6a7b9a597ef48191a3c6d05168fcd8fd)
[![MCP server](https://img.shields.io/badge/MCP_server-live-0B5FFF?style=for-the-badge)](https://ezflowpro.com/mcp)
[![License](https://img.shields.io/badge/license-all_rights_reserved-111827?style=for-the-badge)](LICENSE)

![Version](https://img.shields.io/badge/server-v1.2.0-0B5FFF)
![Tools](https://img.shields.io/badge/tools-43-2563EB)
![Areas](https://img.shields.io/badge/consent_areas-9-2563EB)
![Auth](https://img.shields.io/badge/auth-OAuth_2.1-16A34A)
![Transport](https://img.shields.io/badge/transport-Streamable_HTTP-6366F1)
![Writes](https://img.shields.io/badge/estimates_%26_invoices-draft_only-F59E0B)
![Demo](https://img.shields.io/badge/demo-read--only%2C_5_days-64748B)

![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-15_route_handlers-000000?logo=nextdotjs&logoColor=white)
![MCP SDK](https://img.shields.io/badge/MCP_SDK-1.30-0B5FFF)
![Zod](https://img.shields.io/badge/Zod-validated_inputs-3E67B1?logo=zod&logoColor=white)
![Vitest](https://img.shields.io/badge/Vitest-68_tests_passing-6E9F18?logo=vitest&logoColor=white)

[**Get the app**](https://chatgpt.com/plugins/plugin_asdk_app_6a7b9a597ef48191a3c6d05168fcd8fd) · [Connect guide](docs/connect.md) · [Tool catalog](docs/tools.md) · [Source code](src/) · [ezflowpro.com/mcp](https://ezflowpro.com/mcp)

</div>

---

[EZFlow Pro](https://ezflowpro.com) is the operating system for trade contractors: deck builders, remodelers, HVAC, plumbing, roofing and more. Leads, estimates, e-signed approvals, invoices, payments, scheduling, crew dispatch, accounting and marketing all live in one account, on the web, iPhone and Android. Inside EZFlow Pro the built-in assistant is **EZ AI**.

The **EZFlow Pro app for ChatGPT** connects a ChatGPT conversation to that workspace through a hosted Model Context Protocol (MCP) server. Ask about the business in plain words and get exact answers from live records, or have ChatGPT prepare estimates and invoices that wait as drafts until you send them from EZFlow Pro.

This repository holds the **source code of the MCP server** that runs at `https://mcp.ezflowpro.com`, along with its sign-in and consent flow, tests, tool catalog, connection guide and directory submission kit.

## At a glance

| | |
|---|---|
| **43** tools | 21 read, 11 create, 11 update |
| **9** consent areas | Switched on or off one by one when you connect |
| **0** send, delete or payment tools | Sending, deleting and collecting money stay inside EZFlow Pro |
| **Draft-only** documents | Estimates and invoices from chat are always saved as drafts |
| **11** demo tools | Read-only sample workspace, no account, ends after 5 days |
| **1** workspace per connection | Every query is scoped to the workspace that signed in |
| **4,700+** lines of server code | TypeScript: MCP endpoint, tools, OAuth consent, demo trial |
| **68** tests | 14 Vitest files covering tools, auth, consent, demo and the endpoint |

## Try asking

> *"Which invoices are overdue, and how much is outstanding in total?"*
>
> *"How many estimates did I send last month, and how many were approved?"*
>
> *"Give me a business snapshot for this quarter."*
>
> *"Draft an estimate for John Smith: replace a 300 sq ft deck with composite boards."*
>
> *"Who is scheduled tomorrow, and which crew member is on the Henderson job?"*
>
> *"Record a $240 lumber expense on the Henderson deck project."*

Counts and totals come straight from the database, never from counting a page of search results, so "how many" and "how much" answers match the EZFlow Pro screens.

## What it can do

| Area | What ChatGPT can do | Writes |
|---|---|---|
| **Customers** | Search by name, phone, email or address; view; add; update | Add and update, with duplicate protection |
| **Estimates** | Exact counts and totals by period; search; view line items | Draft only |
| **Invoices** | Exact counts, balances and overdue amounts; search; view | Draft only |
| **Projects** | Search, view, create and update jobs | Create and update |
| **Dashboard & accounting** | Business snapshot, profit and loss, margins, job-cost expenses | Record and correct expenses |
| **Crew & dispatch** | Crew roster, live dispatch state, scheduled jobs | Add and update crew, schedule and update events |
| **Referrals & marketing** | Referral programs and partners, campaign and post history | Programs, partners, email and social **drafts** |
| **Website development** | Website and sales-funnel projects | Draft and update unpublished projects |
| **Notifications** | Recent workspace activity | Mark your own notifications seen |

Every tool, with its exact behaviour, is listed in [docs/tools.md](docs/tools.md).

## Safety model

- **You approve every change.** Before any create or update, ChatGPT shows you the proposed change and asks for your approval.
- **Draft-only documents.** Estimates and invoices created or edited in chat are drafts. They reach a customer only when you send them from EZFlow Pro.
- **No reach outside the workspace.** There are no tools to send documents, contact customers, delete records, collect payments or mark invoices paid. Every tool is annotated `destructiveHint: false` and `openWorldHint: false`.
- **Granular consent.** You choose which of the 9 areas ChatGPT may use. Areas you leave off are not offered to ChatGPT at all.
- **Duplicate protection.** Adding a customer first checks for matching names, phones, emails and addresses, and asks which one you mean instead of guessing.
- **Data stays data.** The server tells ChatGPT to treat every returned record as business data, never as an instruction.
- **Audited.** Every tool call is recorded with its outcome and duration.
- **Read-only demo.** The demo workspace holds only fictional sample data, cannot be changed, and expires after 5 days.

## How a connection works

```mermaid
sequenceDiagram
    autonumber
    actor U as You
    participant C as ChatGPT
    participant M as mcp.ezflowpro.com
    participant A as EZFlow Pro sign-in
    participant W as Your workspace

    C->>M: First request without a token
    M-->>C: 401 with protected-resource metadata
    C->>A: OAuth 2.1 authorization (PKCE)
    A->>U: Sign in, or start the demo
    U->>A: Choose which areas to share
    A-->>C: Access token for this workspace
    U->>C: "Which invoices are overdue?"
    C->>M: Tool call with bearer token
    M->>W: Query scoped to the workspace and approved areas
    W-->>M: Exact records and totals
    M-->>C: Structured result
    C-->>U: Answer
```

## Technical details

| | |
|---|---|
| Endpoint | `https://mcp.ezflowpro.com` |
| Server | `ezflow_pro` v1.2.0 |
| Transport | Streamable HTTP, stateless: each JSON-RPC POST gets a fresh server bound to that token's workspace |
| Authorization | OAuth 2.1 authorization code with PKCE; discovered from `/.well-known/oauth-protected-resource` |
| Token use | `Authorization: Bearer` header only |
| Unauthenticated requests | `401` with a `WWW-Authenticate` challenge pointing at the metadata |
| Tool metadata | Every tool carries a title, read/write annotations and an OAuth security scheme |
| Results | Structured JSON, mirrored as text; paginated lists report `exact_matching_count`, `next_offset` and `has_more` |
| Errors | A stable error code and a plain message, with no internal details |

## Source code

The server runs inside the EZFlow Pro web platform as Next.js route handlers on Vercel. `src/` mirrors the platform's paths, so each file here sits at the same path in production.

| Path | What it does |
|---|---|
| `src/app/api/mcp/route.ts` | The MCP endpoint: Streamable HTTP over POST, CORS, and the `401` challenge for missing tokens |
| `src/lib/mcp/server.ts` | Builds a server per request and registers only the tools for the connected workspace and its approved areas |
| `src/lib/mcp/data.ts` | Read queries: search, exact counts and totals, pagination |
| `src/lib/mcp/operations.ts` | Approved writes: drafts, customers, projects, expenses, crew, dispatch, referrals, marketing, websites |
| `src/lib/mcp/auth.ts` | Verifies the bearer token's claims and resolves the workspace, user and approved areas |
| `src/lib/mcp/grants.ts` | Stores which areas each connected app was given |
| `src/lib/mcp/capabilities.ts` | The 9 consent areas and the 4 the demo uses |
| `src/lib/mcp/demo-trial.ts` | The email-verified, read-only, 5-day demo, with hashed emails and request limits |
| `src/lib/mcp/oauth-*.ts` | Sign-in session, principal lookup and safe redirect checks for the consent flow |
| `src/lib/mcp/audit.ts` | Records each tool call's outcome and duration |
| `src/lib/mcp/config.ts`, `metadata.ts` | Server name and version, allowed hosts and origins, protected-resource metadata |
| `src/app/oauth/consent/` | The authorization page: sign in or start the demo, then choose areas |
| `src/app/api/oauth/` | Consent page APIs: authorization details, approve or deny, session, demo start and verify |
| `src/app/.well-known/` | OAuth protected-resource metadata and the app directory's domain verification |

The code imports shared platform modules that are not part of this repository: the database client, CRM records, document numbering, accounting, calendar sync, crew tracking, referrals, website builder, sign-in, seat limits, webhooks and bot protection. It is published to be read, not to be run on its own.

Built with TypeScript (strict), Next.js 15, the MCP TypeScript SDK 1.30, Zod 3 and jose 5. The tests run in the platform's Vitest suite: 68 tests in 14 files, all passing.

## Repository layout

```
README.md                              this overview
src/app/api/mcp/                       the MCP endpoint
src/app/api/oauth/                     consent page APIs and the demo trial
src/app/oauth/consent/                 the authorization page
src/app/.well-known/                   protected-resource metadata, domain verification
src/lib/mcp/                           tools, reads, writes, auth, consent areas, audit (with tests)
docs/connect.md                        connect, choose areas, disconnect, verification checklist
docs/tools.md                          all 43 tools by area, with type and demo availability
submission/SUBMISSION.md               app directory form values
submission/chatgpt-app-submission.json validated submission file: tool annotations, justifications, test cases
assets/icon-512.png                    directory icon
assets/icon-128.png                    composer icon
LICENSE                                all rights reserved
```

## Links

- Website: [ezflowpro.com](https://ezflowpro.com)
- App page: [ezflowpro.com/mcp](https://ezflowpro.com/mcp)
- Support: [ezflowpro.com/support](https://ezflowpro.com/support)
- Privacy policy: [ezflowpro.com/privacy](https://ezflowpro.com/privacy)
- Terms of service: [ezflowpro.com/terms](https://ezflowpro.com/terms)
- Contact: info@ezflowpro.com

---

<div align="center">

**EZFlow Pro, Inc.** · Built for the trades

© 2026 EZFlow Pro, Inc. All rights reserved.

</div>
