# Tool catalog

The live server (`ezflow_pro` v1.2.0) exposes **43 tools** across **9 areas**: 21 read tools, 11 create tools and 11 update tools. This list is generated from the server's tool registry.

Rules that apply to every tool:

- Everything is scoped to the one workspace the user connected, and only to the areas the user approved on the consent screen. A disabled area's tools are not offered at all.
- Create and update tools run only after the user approves the proposed change in the conversation.
- Estimates and invoices created or edited here are always **drafts**.
- No tool sends a document, contacts a customer, deletes a record, collects a payment or marks an invoice paid.
- Every tool is annotated `destructiveHint: false` and `openWorldHint: false`: it touches nothing outside the connected workspace.

**Demo** marks the 11 read-only tools available in the sample-data demo.

## Workspace

Always available.

| Tool | Type | Demo | What it does |
|---|---|:---:|---|
| `get_workspace` | Read | ✓ | Return the connected EZFlow company, current user, record counts, and MCP safety limits. |

## Customers

Customer records and contact details. Consent area: `customers`.

| Tool | Type | Demo | What it does |
|---|---|:---:|---|
| `search_customers` | Read | ✓ | List all customers or search by name, email, phone, company, street address, city, state, or postal code. Returns matching customers with an exact total. Results are paginated with next_offset and has_more. |
| `get_customer` | Read | ✓ | Get one customer from the connected EZFlow workspace by ID. |
| `create_customer` | Create |  | Save a complete customer as an account-scoped write in the connected EZFlow workspace. Does not contact the customer or publish anything. If customers with a similar name, phone, email, or address already exist, nothing is saved and the possible matches are returned, unless confirmed_new is true. |
| `update_customer` | Update |  | Update the supplied profile or contact fields (name, phone, email, or address and more) on one existing customer, selected by ID. Does not delete or contact the customer. |

## Estimates

Estimate counts, totals and drafts. Consent area: `estimates`.

| Tool | Type | Demo | What it does |
|---|---|:---:|---|
| `summarize_estimates` | Read | ✓ | Exact estimate counts and totals (open, outstanding, pending, won, lost, sent, created) for a year, month, or date range, plus the most recently sent estimate. Open means sent or viewed, never draft. Counts come from the database and are independent of page limits. |
| `search_estimates` | Read | ✓ | Browse estimate records or find them by number, customer, title, project type, current status, or created/sent activity date. Results are paginated: exact_matching_count is authoritative for the total number of matches, and page_record_count is the number on the current page. |
| `get_estimate` | Read | ✓ | Get one estimate and its line items from the connected EZFlow workspace. |
| `create_estimate_draft` | Create |  | Create a draft estimate with a customer and line items. It is saved as a draft and is not sent. |
| `update_estimate_draft` | Update |  | Update a draft estimate’s title, scope, notes, dates, or line-item wording and pricing. Only supplied fields change; supplied line items replace the full list. Sent or approved estimates cannot be changed. |

## Invoices

Invoice counts, balances and drafts. Consent area: `invoices`.

| Tool | Type | Demo | What it does |
|---|---|:---:|---|
| `summarize_invoices` | Read | ✓ | Answer invoice count and date questions, including how many invoices were created, sent, or paid in a month and when the latest invoice was sent or paid. Counts are exact. Latest records are limited to the requested date range, or all time when no range is supplied. |
| `search_invoices` | Read | ✓ | List all invoices or search non-archived invoices by number, customer, project type, or status. Returns an exact total. Results are paginated with next_offset and has_more. |
| `get_invoice` | Read | ✓ | Get one invoice, its line items, balance, and payment-option status. |
| `create_invoice_draft` | Create |  | Create a draft invoice with a customer and line items. It is saved as a draft: it is not sent and no payment is collected. |
| `update_invoice_draft` | Update |  | Update a draft invoice’s scope, notes, due date, or line-item wording and pricing. Only supplied fields change; supplied line items replace the full list. Sent, unpaid, partial, and paid invoices cannot be changed. |

## Projects

Jobs and their status. Consent area: `projects`.

| Tool | Type | Demo | What it does |
|---|---|:---:|---|
| `search_projects` | Read | ✓ | List all projects or search by number, title, customer, project type, or status. Returns an exact total. Results are paginated with next_offset and has_more. |
| `get_project` | Read | ✓ | Get one project and its customer, schedule, scope, and job values. |
| `create_project` | Create |  | Create an active project in the connected EZFlow workspace. |
| `update_project` | Update |  | Update project details. Does not delete the project or change its workflow status. |

## Dashboard & accounting

Business snapshot, profit and loss, job costs. Consent area: `dashboard_accounting`.

| Tool | Type | Demo | What it does |
|---|---|:---:|---|
| `get_dashboard_analytics` | Read |  | Answer business dashboard questions with tenant-scoped customer, lead, estimate, invoice, and project counts, statuses, and values. |
| `get_accounting_summary` | Read |  | Answer accounting and profit-and-loss questions with revenue, recorded expenses, profit, margin, collected invoices, outstanding balances, and overdue balances. |
| `search_accounting_expenses` | Read |  | List recorded job costs with exact totals and pagination, optionally filtered by project, category, or an inclusive date range. |
| `record_accounting_expense` | Create |  | Record a positive job-cost expense in the connected EZFlow workspace. Does not create a payment or bank transfer. |
| `update_accounting_expense` | Update |  | Correct an existing expense in the connected EZFlow workspace. Does not delete it or move money. |

## Crew & dispatch

Crew roster, live dispatch state, scheduled jobs. Consent area: `crew_dispatch`.

| Tool | Type | Demo | What it does |
|---|---|:---:|---|
| `list_crew` | Read |  | Read crew profiles, permissions, rates, active status, and their latest consent-enabled dispatch location state with exact pagination. |
| `create_crew_member` | Create |  | Add a crew profile when a paid seat is available. Does not create or deliver app-login credentials. |
| `update_crew_member` | Update |  | Update a crew profile, pay settings, active state, or permissions. Does not delete the member. |
| `list_dispatch_events` | Read |  | Read scheduled jobs and appointments with customer, crew assignment, time, type, location, and exact pagination metadata. |
| `create_dispatch_event` | Create |  | Create a calendar or dispatch event and optionally assign a crew member. Sync to a connected Google Calendar is best effort. |
| `update_dispatch_event` | Update |  | Update an event’s schedule, details, location, or crew assignment. Does not delete the event. |

## Referrals & marketing

Referral programs, partners, email and social drafts. Consent area: `referrals_marketing`.

| Tool | Type | Demo | What it does |
|---|---|:---:|---|
| `get_referrals` | Read |  | Read the referral program, referrers, affiliates, tracking links, conversion metrics, rewards, commissions, and recent activity. |
| `update_referral_program` | Update |  | Create or update the company referral-program rules and public copy. Existing earned rewards are not rewritten. |
| `create_referral_partner` | Create |  | Add a referrer or affiliate to the connected referral program. |
| `update_referral_partner` | Update |  | Update a referrer or affiliate in the connected referral program. Reward history is kept. |
| `list_marketing_content` | Read |  | Read social posts and email campaigns across Marketing Studio, including draft, scheduled, published, and sent status. Each content type includes exact pagination metadata. |
| `create_email_campaign_draft` | Create |  | Save email-marketing copy as a draft campaign in EZFlow Pro Email Marketing. Never sends the campaign. |
| `create_social_post_draft` | Create |  | Save a social post as a draft in EZFlow Pro Marketing Studio. Never publishes it. |

## Website development

Website and sales-funnel projects. Consent area: `website_development`.

| Tool | Type | Demo | What it does |
|---|---|:---:|---|
| `list_web_projects` | Read |  | Read Website Maker projects, versions, publication state, domains, and deployment status with exact pagination, without publishing or deleting anything. |
| `get_web_project` | Read |  | Read one Website Maker project, including its brief, current reviewed document, messages, versions, assets, SEO context, and deployment state. |
| `create_web_project_draft` | Create |  | Create an unpublished Website Maker project and save its structured business brief. Does not generate, publish, host, or buy a domain. |
| `update_web_project_draft` | Update |  | Rename a Website Maker project or merge changes into its brief. Does not publish, deploy, delete, or purchase anything. |

## Notifications

Workspace notifications. Consent area: `notifications`.

| Tool | Type | Demo | What it does |
|---|---|:---:|---|
| `list_notifications` | Read |  | Read the connected user’s recent customer messages, leads, estimate activity, invoice activity, and unread count. |
| `mark_notifications_seen` | Update |  | Mark the connected user’s notifications as seen and clear their unread badge. Changes only that user’s seen timestamp. |

