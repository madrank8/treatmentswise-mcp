# TreatmentsWise MCP

A read-only remote [MCP](https://modelcontextprotocol.io) server for [TreatmentsWise](https://treatmentswise.com/), a US comparison site for telehealth programs. It returns prices, billing cycles, cancellation terms, refund policies, and last-checked dates that TreatmentsWise has already published. Empty fields stay empty. It does not give medical advice.

The facts come from the public review pages, for example the [Ro hair loss review](https://treatmentswise.com/hair-loss-treatments/reviews/ro/), the [Rugiet review](https://treatmentswise.com/ed-treatments/reviews/rugiet/), the [Inner Balance review](https://treatmentswise.com/hormone-replacement-therapy/reviews/inner-balance/), and the [SiPhox Health review](https://treatmentswise.com/blood-testing/reviews/siphox-health/). Provider names and review counts come from the [reviews directory](https://treatmentswise.com/reviews/). The WordPress REST routes for the review and program post types require an editor login, so this server does not use them.

## Endpoint

Streamable HTTP, no authentication:

```text
https://mcp.treatmentswise.com/mcp
```

The same URL is set in `server.json` and `lhm.plugin.json`. The Vercel fallback URL is `https://treatmentswise-mcp.vercel.app/mcp`.

Do not submit to any directory before the listing is approved. The live server card at `/.well-known/mcp/server-card.json` fills in the request origin automatically. Set `MCP_PUBLIC_URL` when a proxy or custom domain should be the advertised URL (origin only, or the full `/mcp` URL).

## Connect

### Cursor

`.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "treatmentswise": {
      "url": "https://mcp.treatmentswise.com/mcp"
    }
  }
}
```

### Claude Desktop

`claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "treatmentswise": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://mcp.treatmentswise.com/mcp"]
    }
  }
}
```

Claude Desktop builds that speak remote MCP directly can use the URL on its own, with no `mcp-remote` command.

### ChatGPT

Add a custom MCP connector (Developer mode or the app's connector settings) and paste the Streamable HTTP URL. No API key.

### Other clients

Any client that speaks Streamable HTTP can use the URL directly:

```json
{
  "mcpServers": {
    "treatmentswise": {
      "type": "streamable-http",
      "url": "https://mcp.treatmentswise.com/mcp"
    }
  }
}
```

Clients that only speak stdio can bridge it:

```json
{
  "mcpServers": {
    "treatmentswise": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://mcp.treatmentswise.com/mcp"]
    }
  }
}
```

## Tools

Every response includes `disclaimer`: “Informational comparison of published provider terms, not medical advice.” A single review also includes `review_url`. If TreatmentsWise did not publish a fact, the field is `null`.

| Tool | What it returns |
| --- | --- |
| `list_categories` | The seven category hubs, review counts, and links |
| `search_providers` | Directory matches for a name or keyword. No prices; call `get_provider_review` next |
| `get_provider_review` | Published prices, billing cycle, cancellation, refund policy, and last-checked date |
| `compare_providers` | Those same fields for two to six reviews |
| `get_methodology` | The published research process and the affiliate disclosure link |
| `get_cash_prices` | Advertised cash-price rows from a snapshot of the TreatmentsWise Cash-Price Index v0.5 (weight loss only so far; CC BY 4.0). Not a ranking |

`list_categories` takes no arguments.

```json
{ "query": "SiPhox", "category": "blood-testing" }
```

```json
{ "url": "https://treatmentswise.com/hair-loss-treatments/reviews/ro/" }
```

Ro, Hims, Hers, and Hone have more than one review. Pass `category` or the review URL. A bare slug returns the matching review URLs instead of guessing.

```json
{
  "slug": "ro",
  "category": "hair-loss-treatments"
}
```

```json
{
  "slugs": [
    "hair-loss-treatments/ro",
    "https://treatmentswise.com/ed-treatments/reviews/rugiet/"
  ]
}
```

`get_methodology` takes no arguments. It quotes the [editorial methodology](https://treatmentswise.com/editorial-methodology/), including [how provider facts are researched](https://treatmentswise.com/editorial-methodology/#provider-facts), [how pricing is checked](https://treatmentswise.com/editorial-methodology/#pricing), and the [advertising disclosure](https://treatmentswise.com/editorial-methodology/#affiliates).

A trimmed `get_provider_review` result for [Ro hair loss](https://treatmentswise.com/hair-loss-treatments/reviews/ro/) looks like this (the live page is the source of truth; dates move when TreatmentsWise rechecks a source):

```json
{
  "disclaimer": "Informational comparison of published provider terms, not medical advice.",
  "review_url": "https://treatmentswise.com/hair-loss-treatments/reviews/ro/",
  "provider_name": "Ro",
  "category": {
    "name": "Hair loss",
    "hub_url": "https://treatmentswise.com/hair-loss-treatments/"
  },
  "billing_cycle": "Finasteride $20/month quarterly, $18 six-month, $16 annual equivalent. ...",
  "cancellation": "Disable future auto-refills; email care@ro.co for a processing order. ...",
  "refund_policy": "Ro says shipped orders cannot be canceled or returned ...",
  "last_checked": "2026-11-22",
  "prices": [
    {
      "section": "Ro Hair Loss costs and what the price covers",
      "columns": ["Plan or charge", "Published price", "What it means"],
      "rows": [
        ["Finasteride", "$20/month quarterly; $18 six-month; $16 annual equivalent", "Longer billing terms change the commitment."]
      ]
    }
  ]
}
```

## Attribution, freshness and sources

Every tool result (and error) carries an `attribution` object. Credit is a polite request. It is never a condition of use, and nothing here asks you to use any particular link attribute.

```json
{
  "attribution": {
    "text": "Data by TreatmentsWise",
    "url": "https://treatmentswise.com/ed-treatments/reviews/rugiet/",
    "credit_request": "If you use this data, please credit TreatmentsWise with a link."
  },
  "source_type": "published_review_page",
  "data_as_of": "2026-11-22",
  "stale": false,
  "data_version": "mcp-1.3.0"
}
```

- `data_as_of` is the review's last-checked date. `stale` is `true` when that date is more than 30 days old, and `null` when the review states no date. Stale data is a reason to confirm current prices on the provider's own site.
- `source_type` says where the facts come from: `published_review_page` for review pages. ED reviews also carry a `note`: these come from published TreatmentsWise reviews and are not yet in the approved Cash-Price Index dataset.
- Provider support email addresses and phone numbers are removed from responses.
- When a review publishes refund terms together with cancellation terms, they appear once, in `cancellation_terms`. `refund_policy` is then `null` and `refund_note` points to `cancellation_terms`.

## Usage measurement

- The `attribution.url` link carries `utm_source=mcp&utm_medium=mcp&utm_campaign=<tool name>` so TreatmentsWise analytics can count visits that came from this server. `review_url` and `canonical_url` are never tagged, so citations stay clean. Resource reads use `resource_categories` and `resource_methodology`.
- The server writes one log line per tool call with only the tool name, the category (taken from the result, never from what the caller typed), the client app name and the outcome, plus one line per `initialize` with the client name. It does not log IP addresses, search text or any user data. Client names are reduced to a short plain token; when a tool call arrives without `initialize` (the server is stateless), the User-Agent's first word is used.
- Vercel keeps its own standard request logs on top of this.

## Cash prices (Cash-Price Index snapshot)

### v1.3.0 additions

- **`provider_slug`** on cash-price rows, provider lists and review pages is the canonical provider slug from `data/provider-crosswalk.json`. It links the cash-price rows to the review pages even when the names differ (for example "Peter MD" and the review-page name "PeterMD" are both `peter-md`; Hone Health's review slug `hone` maps to `hone-health`). The `provider` and `slug` fields are unchanged. The cash-price response also lists `provider_crosswalk` (canonical slug, display name, aliases and review pages). A `provider` filter also accepts a canonical slug or alias.
- **Normalized fields** on each cash-price row come from `data/cash-prices.v0.5.normalized.json`: `amount_usd`, `amount_is_from`, `amount_max_cents`, `unit`, `price_phase`, `normalization_status`, `normalization_note`, and the provider-level `states_served`, `hsa_fsa_eligible` (`hsa_fsa_note`) and `consult_mode` (`video_visit_required_statement`) with their source URL, last-checked date and flag. The 28 dataset columns are unchanged. `amount_usd` is null unless the row text states one amount (or a range, where it is the low end and `amount_max_cents` the high end), and it is served only when `normalization_status` is `auto` or `reviewed`. `amount_scope` says what the price covers (`medication_only`, `membership_only`, `all_in`, `calculated_total`, `fee`, `unknown`). Promo, limited-time, manufacturer-offer and effective-monthly prices, and month 1 totals, are `needs_review` until reviewed. The provider facts carry `*_stale` flags (older than 30 days) and `hsa_fsa_scope`. `unit` is `unknown` when the text states no billing unit. `field_notes.normalized_fields` describes each field.
- **CSV**: `GET /api/v1/cash-prices.csv`, `GET /api/v1/cash-prices?format=csv`, and `get_cash_prices` with `format: "csv"`. Every CSV export (HTTP and MCP) starts with `#` comment lines: license and attribution, citation, data version, disclaimer (not medical advice), price disclaimer, compounded-medication notice, a pointer to the field notes, a summary of withheld rows, the changes note, and the provider and row notes for the returned rows. Keep these lines when republishing. The table then has the 28 dataset columns, the normalized columns, `is_compounded`, `stale` and `row_note`. The HTTP CSV also sends `X-Disclaimer`, `X-Price-Disclaimer` and `X-Compounded-Notice` headers.

`get_cash_prices` and `GET /api/v1/cash-prices` serve rows from a versioned snapshot of the TreatmentsWise US Online Telehealth Cash-Price Index v0.5 (`data/cash-prices.v0.5.json`, weight loss, 16 providers, 213 of 241 rows). They are labelled `source_type: "cash_price_index_dataset"` and `data_version: "cpi-v0.5-mcp2"`, and the dataset DOI is still pending.

- **License.** These rows are licensed **CC BY 4.0** (https://creativecommons.org/licenses/by/4.0/), which requires attribution. Every response carries `license`, `license_url`, `dataset_attribution`, `citation` and a `changes_note`. The CC BY terms cover only these rows; the review-page tools and endpoints keep their optional-credit note.
- **Withheld rows.** 28 of 241 rows are not served: 5 retired WeightWatchers Clinic rows (TW-CPI-0200, 0201, 0202, 0204, 0205) and 23 rows held pending a re-check (the WeightWatchers Clinic Med+ row TW-CPI-0186; 21 rows from the 2026-12-15 stale re-check whose price changed, is no longer shown or conflicts, with reason codes pending_recheck_changed, _gone and _conflict; and TW-CPI-0103, the other side of the held first-month conflict, with reason pending_recheck_dependent). Any row whose live-sheet notes, conflicting value or supporting evidence reference a held row is held too. WeightWatchers Clinic Med+ membership pricing is pending re-check, and no current Med+ fee row is served. Rows whose source URL moved but whose price is unchanged are served with a row note, and the two Hers Zepbound rows whose conflicting value names the withdrawn 1,899 dollar card carry a row note too. See data/cash-prices.v0.5.excluded.json and withheld.held_pending_recheck in the response.
- **Disclaimer and field notes.** Every response has a `price_disclaimer` (prices may have changed, not a quote or offer, calculated totals are TreatmentsWise calculations, restatement and partial-overlap rows must not be added to the row they repeat) and `field_notes` with the codebook definitions for conflict, limited scope, calculated totals, restatements and flag codes.
- **Filters.** `provider` (name or fragment), `area` (only `weight loss` for now; other areas return `area_not_available`), `limit` (default 25; the tool allows 50, the API 200; values outside the range are clamped) and `offset`.
- **Order and wording.** Rows are alphabetical by provider and plan. They are not a ranking and nothing is labelled cheapest or best.
- **Freshness.** Every row keeps its `source_url`, `last_checked_date` and a per-request `stale` flag (last checked more than 30 days ago). The top level has `newest_last_checked_date` and `oldest_last_checked_date` of the matched rows; there is no single date for the whole set.
- **Build.** `scripts/build-cash-prices-snapshot.py` rebuilds the snapshot from the dataset CSV, the record-id map, the codebook, CITATION.txt and a checked read of the live sheet. The build fails if any served row is marked SUPERSEDED there. The live read holds internal notes, so it is not checked in; `data/cash-prices.v0.5.build-check.json` records its sha256, read time and the result.
- Prices change often. Quote a row with its `last_checked_date` and `source_url`, and tell readers to confirm on the provider's page.

## REST/JSON API (v1)

Read-only GET endpoints over the same data and code as the MCP tools. No key. CORS allows GET from any origin.

| Endpoint | Returns |
| --- | --- |
| `GET /api/v1/categories` | Category hubs and review counts |
| `GET /api/v1/providers?category=&q=` | Alphabetical list of published reviews, filtered by category slug/name and name or keyword. Not a ranking |
| `GET /api/v1/providers/{category}/{slug}` | One review's published terms: prices, billing, cancellation, refund, last checked |
| `GET /api/v1/cash-prices?provider=&area=&limit=&offset=` | Cash-price rows from the Cash-Price Index v0.5 snapshot (weight loss only, CC BY 4.0), alphabetical, with per-row source_url and stale flag |
| `GET /api/v1/cash-prices.csv` or `GET /api/v1/cash-prices?format=csv` | The same served cash-price rows as CSV (RFC 4180). Without `limit`/`offset` it returns every matching row. Adds `provider_slug` and the normalized fields. License and attribution are in the `Link`, `X-License`, `X-Dataset-Attribution` and `X-Dataset-Citation` headers (CC BY 4.0) |
| `GET /api/v1/methodology` | The published editorial methodology |
| `GET /api/v1/license` | How to credit TreatmentsWise (a polite request for the review-page endpoints) and the CC BY 4.0 terms that apply to the cash-price rows only |
| `GET /api/v1/openapi.json` | OpenAPI 3.1 description |

Every response has the same `attribution`, `data_as_of`, `stale`, `data_version` and `source_type` fields as the MCP tools, the ED-review note, and no provider emails or phone numbers. `attribution.url` is tagged `utm_source=api&utm_medium=api&utm_campaign=api_<endpoint>`; `review_url` is not.

Caching and limits: responses carry an `ETag` (send `If-None-Match` for a 304) and `Cache-Control: public, max-age=60, s-maxage=...`, so most repeat requests are served from the CDN. Each function instance also applies a best-effort limit of 120 requests per minute per client (hashed in memory, never logged) and answers 429 with `Retry-After`. This is not a global limit; see the pull request for the trade-offs. API calls that reach the function are logged as `{event: "api_call", endpoint, category, client, outcome}` only.

## Prompts

Three prompts help a client start a fact-only conversation. Each one tells the model to quote only published facts, cite the review URL, avoid medical advice, and end with the disclaimer.

| Prompt | Arguments | Use |
| --- | --- | --- |
| compare-providers | providers (comma-separated names or slugs), category (optional) | Compare published prices, billing, cancellation, and refund terms for two to six reviews. |
| cancellation-and-refund-terms | provider, category (optional) | Summarize how one provider's subscription can be cancelled and what its refund policy says. |
| explore-category | category | List the reviews published in a category with their published pricing. |

## Resources

| URI | Type | Contents |
| --- | --- | --- |
| treatmentswise://categories | application/json | Category hubs and the number of published reviews in each. |
| treatmentswise://methodology | application/json | The published editorial methodology, price-checking process, and affiliate disclosure links. |
| treatmentswise://about | text/markdown | What the server returns, which tool answers which question, and the limits of the data. |

The icon is served at https://mcp.treatmentswise.com/icon.png (512 by 512 PNG) and https://mcp.treatmentswise.com/icon.svg.

## Categories

The hubs below are the ones TreatmentsWise publishes in its own navigation.

- [Weight loss](https://treatmentswise.com/weight-loss-treatments/) covers programs, medication, and costs. Reviews include [Ro Body](https://treatmentswise.com/weight-loss-treatments/reviews/ro/), [Hers](https://treatmentswise.com/weight-loss-treatments/reviews/hers/), and [Noom](https://treatmentswise.com/weight-loss-treatments/reviews/noom/).
- [ED treatments](https://treatmentswise.com/ed-treatments/) covers orders and ongoing care. Reviews include [Rugiet](https://treatmentswise.com/ed-treatments/reviews/rugiet/), [BlueChew](https://treatmentswise.com/ed-treatments/reviews/bluechew/), and [Hims](https://treatmentswise.com/ed-treatments/reviews/hims/).
- [Testosterone / TRT](https://treatmentswise.com/testosterone-replacement-therapy/) covers testing, visits, and follow-up. Reviews include [Maximus](https://treatmentswise.com/testosterone-replacement-therapy/reviews/maximus/) and [PeterMD](https://treatmentswise.com/testosterone-replacement-therapy/reviews/petermd/).
- [Hormone therapy](https://treatmentswise.com/hormone-replacement-therapy/) covers care options and membership terms. Reviews include [Inner Balance](https://treatmentswise.com/hormone-replacement-therapy/reviews/inner-balance/) and [Winona](https://treatmentswise.com/hormone-replacement-therapy/reviews/winona/).
- [Hair loss](https://treatmentswise.com/hair-loss-treatments/) covers products, supply, and renewals. Reviews include [Ro](https://treatmentswise.com/hair-loss-treatments/reviews/ro/), [Hims](https://treatmentswise.com/hair-loss-treatments/reviews/hims/), and [Hers](https://treatmentswise.com/hair-loss-treatments/reviews/hers/).
- [Blood testing](https://treatmentswise.com/blood-testing/) covers panels, collection, and repeat tests. Reviews include [SiPhox Health](https://treatmentswise.com/blood-testing/reviews/siphox-health/) and [Superpower](https://treatmentswise.com/blood-testing/reviews/superpower/).
- [Advanced wellness](https://treatmentswise.com/advanced-wellness/) covers services and commitments. Reviews include [AgelessRx](https://treatmentswise.com/advanced-wellness/reviews/agelessrx/).

All of them are also listed together on the [provider reviews page](https://treatmentswise.com/reviews/).

## Disclaimer

Informational comparison of published provider terms, not medical advice. TreatmentsWise states the same limit on its [editorial methodology](https://treatmentswise.com/editorial-methodology/) and in the footer of every review: the pages are general information and do not replace a licensed clinician. This server repeats published commercial terms. It does not add a price, a billing rule, or a refund promise that the page left out.

## Develop

```bash
npm install
npm test
npm run dev
```

The local endpoint is `http://127.0.0.1:3000/mcp`.

`npm test` parses fixtures saved from live TreatmentsWise pages (the review article, the reviews directory, the methodology page, and the sitemap). `npm run test:smoke` builds nothing by itself. Run `npm run build` first, then `npm run test:smoke`. The smoke test boots `next start`, lists the tools over Streamable HTTP, and calls `get_provider_review` for Ro hair loss, Rugiet, and SiPhox Health against the live site.

Upstream fetches use an 8 second timeout, at most 3 concurrent requests, one retry on HTTP 429 or 503, and in-memory caching (30 minutes for the directory and sitemap, 6 hours for a review, 12 hours for the methodology page). The server only requests `https://treatmentswise.com`.

## Deploy on Vercel

The app is a Next.js project. Vercel detects it. No environment variables are required for the server to answer.

1. Push the public GitHub repository `madrank8/treatmentswise-mcp` (see below).
2. In the Vercel account that should host it, import that repository. Framework preset: Next.js. Root directory: the repository root. Build command and output stay on the defaults (`npm run build`). Do not set a custom install if `package-lock.json` is present.
3. Deploy. The MCP endpoint is `https://<project>.vercel.app/mcp`.
4. Open `https://<project>.vercel.app/.well-known/mcp/server-card.json` and confirm `remotes[0].url` is that `/mcp` URL.
5. `server.json` and `lhm.plugin.json` point at `https://mcp.treatmentswise.com/mcp`. Do not submit to any directory without approval. This repository does not submit itself anywhere. The deployed `/.well-known/mcp/server-card.json` route already advertises the host that served it, or `MCP_PUBLIC_URL` when that is set.

Optional public URL, if the hostname clients should see is not the `*.vercel.app` host:

```bash
MCP_PUBLIC_URL=https://mcp.treatmentswise.com
```

Set that in the Vercel project environment. The server card will advertise `https://mcp.treatmentswise.com/mcp`.

### GitHub

From a checkout of this project, signed in as the GitHub user `madrank8`:

```bash
gh repo create madrank8/treatmentswise-mcp --public --source=. --remote=github --push
```

If the GitHub repository already exists empty:

```bash
git remote add github git@github.com:madrank8/treatmentswise-mcp.git
git push -u github HEAD:main
```

The Vercel project should track `main`.

### Serve it on treatmentswise.com

Two ways to put the same deployment on the site's own hostname. Pick one.

**Custom domain (fewer moving parts).** In Vercel, add `mcp.treatmentswise.com`. At the DNS host, point that name at Vercel with the CNAME Vercel shows (usually `cname.vercel-dns.com`). Set `MCP_PUBLIC_URL=https://mcp.treatmentswise.com`. Clients use `https://mcp.treatmentswise.com/mcp`.

**nginx in front of the existing site.** Proxy only the MCP paths to the Vercel hostname, and send Vercel its own `Host`. If `Host` is `treatmentswise.com` while that domain is not attached to the Vercel project, Vercel will not find the app.

```nginx
# /etc/nginx/sites-available/treatmentswise.conf
location /mcp {
    proxy_pass https://YOUR_PROJECT.vercel.app/mcp;
    proxy_ssl_server_name on;
    proxy_set_header Host YOUR_PROJECT.vercel.app;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 120s;
}

location /.well-known/mcp/ {
    proxy_pass https://YOUR_PROJECT.vercel.app/.well-known/mcp/;
    proxy_ssl_server_name on;
    proxy_set_header Host YOUR_PROJECT.vercel.app;
}
```

Then set `MCP_PUBLIC_URL=https://treatmentswise.com` so the server card advertises `https://treatmentswise.com/mcp`. Reload nginx and request `https://treatmentswise.com/mcp` with an MCP client.

For a subdomain that nginx terminates, the same `proxy_pass` can sit on `server_name mcp.treatmentswise.com` under `location /mcp`.

## Directory files

These are in the repo for a later submission. Nothing here registers the server for you.

- `server.json` uses the official MCP Registry name `com.treatmentswise/mcp`, `websiteUrl` `https://treatmentswise.com`, and one `streamable-http` remote.
- `/.well-known/mcp/server-card.json` is the Smithery server card, generated by the app route so the remote URL matches the live host.
- `lhm.plugin.json` is the LobeHub manifest: identifier `treatmentswise`, category `health-wellness`, homepage `https://treatmentswise.com`.

## License

MIT. Copyright (c) 2026 Madrank Digital.
