<p align="center"><img src="docs/assets/logo.svg" alt="Feishu MCP project logo" width="112" height="112"></p>

# Feishu / Lark MCP

[简体中文](README.md) | **English**

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
![Version](https://img.shields.io/badge/version-1.0.3-blue)
![Node.js](https://img.shields.io/badge/Node.js-24%2B-339933)
![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP-6366f1)
![Docker](https://img.shields.io/badge/Docker-ready-2496ed)
![Tools](https://img.shields.io/badge/tools-109-0d9488)

A self-hosted Model Context Protocol (MCP) server connecting Feishu (China) and Lark (international) OpenAPI capabilities to ChatGPT, Gemini and remote MCP clients that support the relevant OAuth flow. Manage documents, knowledge spaces, Drive, Sheets, Base, calendars, tasks, contacts and messaging through an AI assistant.

**Read-only by default · Independent admin dashboard · Dual identities · Single instance**

Designed for a trusted single owner or organization administrator, not a multi-tenant SaaS. This is not an official product of Feishu, Lark, OpenAI or Google.

## Contents

- [Features](#features)
- [Admin dashboard preview](#admin-dashboard-preview)
- [Architecture and identities](#architecture-and-identities)
- [Quick start](#quick-start)
- [Feishu and Lark configuration](#feishu-and-lark-configuration)
- [Deployment](#deployment)
- [Environment variables](#environment-variables)
- [Connect AI clients](#connect-ai-clients)
- [Admin dashboard and personal authorization](#admin-dashboard-and-personal-authorization)
- [Examples and limitations](#examples-and-limitations)
- [Operations and security](#operations-and-security)
- [Troubleshooting](#troubleshooting)
- [Development and testing](#development-and-testing)

## Features

v1.0.3 defines **109 tools**: 99 application-identity tools (52 read-only and 47 write) and 10 optional personal-identity read-only tools. Actual availability depends on environment flags, admin policy, linked client grants and upstream permissions.

| Module | Tools | Capabilities |
| --- | ---: | --- |
| Connection | 1 | Validate app credentials |
| Documents | 11 | Read text/blocks, create/append Markdown, native images, rich-text find/replace and indexed block deletion |
| Drive | 7 | Root, listing, title search, folders, copy and move |
| Wiki | 13 | Spaces, nodes, trees, create/edit/move, document migration and task status |
| Calendar | 7 | List/read/create/update calendars and events |
| Tasks | 9 | Tasks and tasklists, create, update, complete/reopen |
| Sheets | 12 | Workbooks, worksheets, range read/write, batch operations, append |
| Base | 14 | Tables, fields, views, record searches and batch writes |
| Contacts | 5 | Departments, children and basic member information |
| Messaging | 12 | Group search/create, members, history, send and reply |
| File conversion | 8 | Upload/download, Office/Markdown import/export, asynchronous status |
| Personal identity | 10 | Profile, Drive, document search/read, calendar, Wiki and tasks |

- Remote Streamable HTTP, official MCP SDK, OAuth dynamic client registration, authorization code + PKCE, refresh and revocation.
- Independent Admin UI: module/tool policies, client and personal authorization management, connection checks and bounded telemetry.
- Native Markdown headings, lists, tables, images and formatting through OpenAPI rather than browser automation.
- No whole-file/document or other resource deletion. Body-block deletion requires preview confirmation. No arbitrary URL requests, generic local file reads or personal-identity write tools.

## Admin dashboard preview

These screenshots show the actual v1.0.3 Admin frontend rendered locally with synthetic accounts, grants, call counts and dates. They do not depict a live service or real Feishu accounts. The current Admin interface is in Chinese.

### Tool policy and service overview

![Admin dashboard tool policy and service overview](docs/assets/admin-overview.png)

### MCP client management

![ChatGPT and Gemini client authorization management](docs/assets/admin-clients.png)

### Personal identity authorization

![Independent personal grant cards and matching pending confirmation](docs/assets/admin-authorization.png)

With development dependencies and Microsoft Edge installed, run `npm run docs:screenshots` to regenerate the demo locally. The script loads only actual frontend files and synthetic data, without reading production configuration or calling Feishu APIs. The original SVG project mark is not an official Feishu/Lark logo.

## Architecture and identities

```mermaid
flowchart LR
    A["ChatGPT / Gemini / MCP Client"] -->|"HTTPS + MCP OAuth"| B["MCP Server"]
    C["Administrator"] -->|"Independent admin session"| B
    B -->|"tenant_access_token"| D["Feishu / Lark OpenAPI"]
    B -->|"Explicit personal OAuth (read only)"| D
    B --> E["Private persistent state"]
```

| Authorization | Purpose | How it is obtained |
| --- | --- | --- |
| MCP OAuth | Allow an AI client to call the server | Connect the client and enter `MCP_OWNER_PASSWORD` |
| Application identity | Access resources granted to the app | Server exchanges App ID / Secret for a `tenant_access_token` |
| Optional personal OAuth | Read resources accessible to an explicitly authorized user | Consent and confirm in Admin to obtain a `user_access_token` |

MCP OAuth and personal OAuth are separate flows. Application identity is not human identity: API scopes do not imply resource access. Personal tools never silently fall back to the application identity. Personal authorization is tied to an exact MCP client grant, not shared globally.

## Quick start

1. Create a self-built enterprise application in the appropriate platform and obtain App ID / Secret.
2. Request necessary application scopes, enable bot capability if needed, configure resource access and publish the app.
3. Prepare a Docker host, your own HTTPS hostname and a copy of this source repository.
4. Create `.env`, pull the public image (or build from source), and run via Docker Run or Compose.
5. Configure the HTTPS reverse proxy, check `/healthz` and connect an AI client.
6. For personal identity, configure user scopes and the OAuth callback, then confirm the binding in Admin.

Start read-only with isolated test resources. Deployment hostnames and identifiers are generic examples; the GHCR address is the actual public image. No public hosted MCP service is preconfigured.

## Feishu and Lark configuration

### 1. Create an app

| Platform | Developer console | `FEISHU_API_BASE_URL` |
| --- | --- | --- |
| Feishu (China) | [Feishu Open Platform](https://open.feishu.cn/app) | `https://open.feishu.cn` |
| Lark (international) | [Lark Developer Console](https://open.larksuite.com/app) | `https://open.larksuite.com` |

Create a **self-built enterprise app**. Enter a name and description and retrieve App ID and App Secret from credentials/basic information. Credentials are not interchangeable between platforms. Never expose the App Secret in an AI client, public repository, screenshot or chat.

Enable Bot capability for groups and messaging. The server calls OpenAPI on demand; event subscriptions, message callbacks, web app capability and public bot webhooks are not required.

### 2. Application identity scopes (Tenant Permissions)

Under Permissions, request **tenant/application** scopes for the required features. This table provides common scope keys or permission categories as a starting point, not an exhaustive set applicable to every tenant and endpoint. Follow each official API's permission requirements and the developer console. Prefer granular read scopes; request writes only as needed.

| Module | Example read scopes | Example write scopes / notes |
| --- | --- | --- |
| Docx | `docx:document:readonly` | `docx:document`, `docx:document.block:convert`; images `docs:document.media:upload` |
| Drive | `drive:drive:readonly`, `space:document:retrieve` | `space:folder:create`, `docs:document:copy`, `space:document:move`; `drive:drive` if required |
| Wiki | `wiki:wiki:readonly` | `wiki:wiki`; content and migration also require Docx/Drive scopes |
| Calendar | `calendar:calendar:readonly`, `calendar:calendar.event:read` | `calendar:calendar` or granular calendar/event creation/update scopes |
| Tasks | `task:task:read`, `task:tasklist:read` | `task:task:write`, `task:tasklist:write` |
| Sheets | `sheets:spreadsheet:readonly` | `sheets:spreadsheet` or granular worksheet/cell permissions |
| Base | `bitable:app:readonly` | `bitable:app` or granular table, field and record permissions |
| Contacts | Search for department, department member and basic user information read permissions | No contacts write scopes needed; configure the contacts data range separately |
| Messaging | `im:chat:read` / `im:chat:readonly`, `im:chat.members:read`, `im:message:readonly`; `im:message.group_msg` only for full group history | `im:chat:create`, `im:message:send_as_bot`; reply permissions as required by API |
| Files and conversion | `drive:file:download` and relevant document read scopes | `drive:file:upload`, `docs:document.media:upload`, `docs:document:import`, `docs:document:export` |

Scope availability, names and approval requirements can change. Avoid requesting unnecessary permissions in bulk. See the [Feishu authorization overview](https://open.feishu.cn/document/home/introduction-to-scope-and-authorization/overview) and [Lark API scopes](https://open.larksuite.com/document/server-docs/getting-started/overview-of-app-scopes).

### 3. Resource access

- **Contacts:** configure the range of contacts data to access (selected departments/members) in Permissions. Administrators can also configure this in the organization admin console. Use all members only when needed. App availability and data access range are different.
- **Docs, Drive, Sheets, Base:** grant the app or bot appropriate viewing/editing rights via supported collaboration/sharing controls. App-created files may reside in application Drive rather than a human user's Drive.
- **Wiki:** create an isolated test knowledge space, create an internal group in Feishu/Lark and add the app bot. Grant that group the required role in Wiki space member settings (administrator for full create/move tests in an isolated space). If space policy disallows this approach, use the official Wiki member procedure. `feishu_create_chat` creates a private internal app-owned group but does not invite users or configure Wiki permissions.
- **Messaging:** the bot must be in the target group with relevant read/send permissions. Full group history is sensitive; request it only if necessary.
- **Calendar and tasks:** application identity only accesses app-owned or explicitly authorized resources. Use optional personal read-only tools for personal resources.

See [app data permissions](https://open.larksuite.com/document/home/introduction-to-scope-and-authorization/configure-app-data-permissions), [Docs overview](https://open.feishu.cn/document/server-docs/docs/docs-overview) and a [Wiki authorization example](https://open.feishu.cn/community/articles/7293415563448238084).

### 4. Optional: user identity scopes (User Permissions)

Skip this for application-only operation. To enable personal OAuth, select **user permissions** in the developer console and request the necessary scopes:

| Scope | Personal capability |
| --- | --- |
| `contact:user.base:readonly` | Basic profile |
| `docx:document:readonly` | Docx text |
| `drive:drive:readonly` | Drive listing |
| `search:docs:read` | Search accessible documents |
| `calendar:calendar:readonly` | Calendars |
| `calendar:calendar.event:read` | Events |
| `wiki:wiki:readonly` | Wiki spaces and nodes |
| `task:task:read` | Tasks |
| `task:tasklist:read` | Related tasklist permission if needed |
| `offline_access` | Refresh tokens, automatically included in the authorization request |

Start with profile, documents and Drive, then extend as needed. Under Security Settings / Secure Domains / Redirect URLs, add this exact full callback:

```text
https://mcp.example.com/admin/user/callback
```

Replace the origin with your own `PUBLIC_BASE_URL` and keep the path. This is the Feishu/Lark personal OAuth callback, **not** the MCP URL or the ChatGPT/Gemini callback. See [Feishu access tokens and redirect configuration](https://open.feishu.cn/document/server-docs/api-call-guide/calling-process/get-access-token) and [Lark redirect configuration](https://open.larksuite.com/document/ukTMukTMukTM/uETOwYjLxkDM24SM5AjN).

### 5. Publish the app

Open Version Management and Release, create a version, select app availability, submit for release and obtain administrator approval where required. Republish as required when scopes, bot capability or availability change. Reauthorize each selected grant in Admin after expanding personal scopes; existing tokens do not gain new scopes automatically.

See [custom app review and release](https://open.feishu.cn/document/best-practices/intro-to-custom-app-review).

## Deployment

### Shared preparation: environment and image

Run these Linux shell commands in the source directory. Docker Engine and Compose v2 or compatible tooling are required.

```bash
cp .env.example .env
chmod 600 .env
# Generate two independent random passwords locally.
openssl rand -hex 32
openssl rand -hex 32
```

Edit `.env` and replace every placeholder with your own configuration. Never commit this file. Example for application identity with optional Admin:

```dotenv
APP_ID=<your-app-id>
APP_SECRET=<your-app-secret>
FEISHU_API_BASE_URL=https://open.feishu.cn
PUBLIC_BASE_URL=https://mcp.example.com
MCP_OWNER_PASSWORD=<random-password-at-least-32-characters>
ADMIN_PASSWORD=<different-random-password-at-least-32-characters>
ENABLE_WRITE=false
ENABLE_USER_OAUTH=false
USER_OAUTH_SCOPES=
MCP_PORT=8787
IMAGE=ghcr.io/tuutoo/feishu-mcp:1.0.3
```

Recommended: pull the published Linux amd64 image from GHCR without signing in:

```bash
docker pull ghcr.io/tuutoo/feishu-mcp:1.0.3
```

Alternatively build locally and set `IMAGE` to `feishu-mcp:1.0.3` (for Docker Run, also replace the final image argument):

```bash
docker build -t feishu-mcp:1.0.3 .
```

For a remote host or Stack, optionally publish to a registry you control:

```bash
docker tag feishu-mcp:1.0.3 registry.example.com/your-org/feishu-mcp:1.0.3
docker login registry.example.com
docker push registry.example.com/your-org/feishu-mcp:1.0.3
```

Set `IMAGE` to your actual pullable image. This example registry is not a published image address. Do not use untrusted images or put credentials in a Dockerfile.

### Option A: Docker Run

```bash
docker volume create feishu-mcp-data

docker run -d \
  --name feishu-mcp \
  --restart unless-stopped \
  --init \
  --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,size=32m \
  --stop-timeout 35 \
  --cap-drop ALL \
  --security-opt no-new-privileges:true \
  --env-file .env \
  -e HOST=0.0.0.0 \
  -e PORT=8787 \
  -e STATE_PATH=/app/data/oauth.json \
  -p 127.0.0.1:8787:8787 \
  -v feishu-mcp-data:/app/data \
  --health-cmd='node -e "fetch(\"http://127.0.0.1:8787/healthz\").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"' \
  --health-interval=30s \
  --health-timeout=5s \
  --health-retries=3 \
  ghcr.io/tuutoo/feishu-mcp:1.0.3

docker ps --filter name=feishu-mcp
curl -fsS http://127.0.0.1:8787/healthz
```

For `docker run --env-file`, use single-line `KEY=value` without quotes or `export`. Recreate the container after editing `.env` without deleting the data volume. `MCP_PORT` is Compose-only; change the published host port in `-p` for Docker Run.

### Option B: Docker Compose / Stack

The included [compose.yaml](compose.yaml) provides a persistent named volume, read-only root filesystem, security options and health checks. With the default public image in `.env`:

```bash
# Published image
docker compose config --quiet
docker compose pull
docker compose up -d
docker compose ps
curl -fsS http://127.0.0.1:8787/healthz
```

For a locally built image, set `IMAGE` to feishu-mcp:1.0.3 and run:

```bash
docker compose up -d --pull never
docker compose ps
```

For Docker Stack managers such as Portainer and Dockhand:

1. Create a Stack named `feishu-mcp` and paste the repository's `compose.yaml`.
2. Import or set the variables from `.env.example` in the Stack environment UI with your own values. `IMAGE` must exist on the target host or be pullable.
3. Verify interpolation support, keep credentials in private environment configuration, and do not commit your real `.env`.
4. Deploy and check Healthy, `/healthz` and the Admin connection check.

For a bind mount instead of a named volume on Linux, create an isolated private directory (the image runs as node, UID/GID 1000):

```bash
sudo install -d -m 700 -o 1000 -g 1000 /srv/feishu-mcp/data
```

Replace the service volume with `/srv/feishu-mcp/data:/app/data`. Docker Run and Compose are alternatives; do not start competing containers with the same name, state directory or port. One instance only. Compose named volumes normally carry a project-name prefix.

### Option C: local Node.js development

Requires Node.js 24+ and npm. Windows or Linux:

```bash
npm ci
npm run setup
# Edit .env locally before starting.
npm start
```

`npm run setup` creates `.env` and a random owner password only if the file does not exist; fill in the remaining values. For local testing, use `PUBLIC_BASE_URL=http://127.0.0.1:8787`. The default non-container bind address is `127.0.0.1:8787` and state resides under `data/`. Actual remote clients require a reachable HTTPS URL.

### HTTPS reverse proxy / Cloudflare Tunnel

`PUBLIC_BASE_URL` must be the complete external **origin** (scheme, host, optional port; no path/query/fragment). The container can serve HTTP behind a TLS-terminating proxy.

Nginx example (inside an existing HTTPS server block):

```nginx
location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 120s;
    client_max_body_size 4m;
}
```

For Cloudflare Tunnel, route your hostname to `http://127.0.0.1:8787` on the host. If cloudflared runs in another container, use a dedicated shared Docker network and route to `http://feishu-mcp:8787`; the other container's localhost is not the MCP server. Forward the entire service, not just `/mcp`. Do not add an interactive login to machine-facing OAuth endpoints or expose port 8787 directly to the public Internet.

| URL | Purpose |
| --- | --- |
| `https://mcp.example.com/healthz` | Process health (not upstream permission check) |
| `https://mcp.example.com/mcp` | Authenticated MCP Streamable HTTP |
| `https://mcp.example.com/admin/` | Independent Admin when enabled |
| `https://mcp.example.com/admin/user/callback` | Personal OAuth callback, not a page to open manually |

## Environment variables

| Variable | Required / default | Description |
| --- | --- | --- |
| `APP_ID` | Required | Custom app ID |
| `APP_SECRET` | Required | Custom app secret |
| `FEISHU_API_BASE_URL` | Feishu default | Only `https://open.feishu.cn` or `https://open.larksuite.com` |
| `PUBLIC_BASE_URL` | Required in production | External HTTPS origin; loopback HTTP for local testing |
| `MCP_OWNER_PASSWORD` | Required | MCP client approval password, at least 32 characters |
| `ADMIN_PASSWORD` | Empty | Independent admin password, at least 32 characters and different from owner; empty disables Admin |
| `ENABLE_WRITE` | `false` | `true` enables application writes; admin policy cannot exceed this ceiling |
| `ENABLE_USER_OAUTH` | `false` | Optional personal read-only OAuth; needs independent Admin password and scopes |
| `USER_OAUTH_SCOPES` | Empty | Space-separated supported read scopes; `offline_access` is automatically included |
| `IMAGE` | Required by Compose | Versioned local or private-registry image |
| `MCP_PORT` | `8787` | Compose host port |
| `HOST` / `PORT` | `127.0.0.1` / `8787` | Service bind address/port; container HOST is 0.0.0.0 |
| `STATE_PATH` | `data/oauth.json` | Docker uses `/app/data/oauth.json` |
| `POLICY_PATH` | `policy.json` beside state file | Optional advanced writable private path; explicitly pass it through Compose if customized |

Minimal personal configuration (set a separate nonempty Admin password):

```dotenv
ENABLE_USER_OAUTH=true
USER_OAUTH_SCOPES=contact:user.base:readonly docx:document:readonly drive:drive:readonly
```

After all necessary user scopes are approved, extend as required:

```dotenv
USER_OAUTH_SCOPES=contact:user.base:readonly docx:document:readonly drive:drive:readonly search:docs:read calendar:calendar:readonly calendar:calendar.event:read wiki:wiki:readonly task:task:read task:tasklist:read
```

Recreate the container after changing configuration. Environment variables alone do not grant upstream permissions.

## Connect AI clients

### ChatGPT

Your account or workspace must support custom MCP apps. Follow the [official connection guide](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) to app settings (enable Developer Mode if required by the current UI) and create a custom app:

- Name: Feishu MCP (customizable).
- MCP URL: `https://mcp.example.com/mcp`.
- Authentication: OAuth, dynamic client registration; do not enter the Feishu App Secret in the client.
- Enter `MCP_OWNER_PASSWORD` on the service approval page, complete the redirect, refresh discovery and call `feishu_check_connection`.

### Gemini

In a Gemini client/workspace that supports custom remote MCP, create a connection with the same URL, choose OAuth and complete the service approval page. UI and availability depend on the product version, account and organization policies. Not all Gemini clients support custom remote MCP.

The server allowlists known official ChatGPT callbacks `/connector_platform_oauth_redirect` and `/connector/oauth/...` plus specific Google `oauth-redirect*.googleusercontent.com` hosts and paths. See [src/auth.mjs](src/auth.mjs) for exact rules. Loopback HTTP callbacks are allowed only for local testing. Do not disable callback validation to support additional clients.

## Admin dashboard and personal authorization

### Admin

Set `ADMIN_PASSWORD` and open `https://mcp.example.com/admin/`. Sign in with the independent Admin password.

- Check upstream credentials, version, tool counts and uptime.
- Toggle modules and individual tools; saved policy applies to subsequent requests. Docker's write ceiling remains in effect.
- List clients, revoke MCP authorization, inspect personal status, token expiry and last refresh time.
- The latest 200 telemetry events contain only tool name, time, duration and result, not arguments, document bodies, tokens or raw API errors. Restart clears telemetry.

Enabled counts reflect server policy, not proof that every upstream API scope has been approved.

### Bind personal identity

1. Configure and publish user scopes and the callback URL; enable personal OAuth.
2. Complete MCP OAuth in the AI client first.
3. Sign in to Admin, locate the target client and grant fingerprint, then authorize or reauthorize.
4. Consent on the official Feishu/Lark page. Back in Admin, verify the account, scopes and target in the **matching grant card**, then confirm binding.
5. Refresh client discovery and call `feishu_user_status` and `feishu_user_profile`.

Ten personal tools: `feishu_user_status`, `feishu_user_profile`, `feishu_user_list_files`, `feishu_user_search_documents`, `feishu_user_read_document`, `feishu_user_list_calendars`, `feishu_user_list_calendar_events`, `feishu_user_list_wiki_spaces`, `feishu_user_list_wiki_nodes`, `feishu_user_list_tasks`.

Each grant has an independent binding. Disconnecting personal identity does not revoke the MCP connection; revoking a grant blocks its personal access. Reauthorize after adding scopes. Refresh is on demand, not scheduled. Revoke upstream consent on the official Feishu/Lark page if needed.

## Examples and limitations

Try these tasks in a connected AI client (writes require `ENABLE_WRITE=true` and appropriate upstream permissions):

| Example | Tools |
| --- | --- |
| Verify the Feishu connection | `feishu_check_connection` |
| Create a Markdown project report and append a summary | `feishu_create_document_markdown`, `feishu_append_document_markdown` |
| Find a Wiki space and list its tree | `feishu_list_wiki_spaces`, `feishu_get_wiki_tree` |
| Read document text and revision | `feishu_read_document`, `feishu_get_document_info` |
| Read Sheet A1:C10 and append rows | `feishu_read_sheet_range`, `feishu_append_sheet_rows` |
| Search Base records and update selected fields | `feishu_search_records`, `feishu_update_record` |
| List my calendars and tasks | `feishu_user_list_calendars`, `feishu_user_list_tasks` |
| Search a specific group for a keyword | `feishu_search_chat_messages` |

- Document reads return `document_text`, `document_id`, `character_count`, `empty`, plus node metadata for Wiki. Since v0.12.1 these tools no longer use the old `content` field. Page through blocks for larger app-accessible documents; personal reads currently expose plain text.
- Markdown is limited to 100000 characters and 1000 converted blocks per call, up to four images of 2 MiB each (PNG/JPEG/GIF/WebP). Remote images require public HTTPS DNS names; no private addresses or redirects. No automatic attachment bridge. Inspect `image_status` on partial failures rather than retrying the whole insertion.
- Wiki node tokens differ from underlying object tokens. Move/migration changes the original resource's location and potentially inherited permissions; it is not a copy. Create spaces and configure members in Feishu/Lark.
- Application Drive uses title traversal; Wiki tree max depth 10, 30 pages and 200 nodes; message search scans one group up to 10 pages and 30 matches. Inspect `complete`, `stop_reason` and pagination tokens.
- Calendar queries cover at most 90 days; timestamps require explicit UTC offsets. Sheets use sheet ID + A1 ranges (e.g. `sheet_example!A1:C10`), up to 20 batch ranges, 10000 cells, 500 KB; overwrite replaces existing values. Base batches up to 100 records and 500 KB.
- Uploads max 2 MiB, ordinary download chunks max 350000 bytes, export download max 350000 bytes. Import DOC/DOCX/MD/TXT, XLS/XLSX/CSV; export DOCX/PDF, XLSX/CSV where supported. Poll asynchronous task status before downloading. Office round-trips are not guaranteed lossless.
- Upstream JSON limit 16 MiB, MCP JSON result limit 500000 characters, authenticated request limit 3 MiB. Reduce page/range size if needed. Writes are not automatically retried; inspect resources after timeouts or partial failures.
- Mock tests do not replace your own live resource, scope, natural-expiry token refresh and client compatibility checks. Not every API/client combination has been exercised in production.

### Rich-text find and replace (v1.0.2)

Enable ENABLE_WRITE and grant application Docx edit access. The existing feishu_replace_document_block_text tool still accepts full expected_text/new_text and the document revision, preserving unchanged rich-text styles. Spans across distinct styles are rejected by default; explicitly use style_policy=first to inherit the first run. Different hyperlink boundaries and blocks containing mentions, equations or comments are protected. Prefer feishu_find_replace_document_text for case-sensitive literal matching.

1. Supply document_id, find_text, replace_text, replace_all=true and dry_run=true (preview default); inspect complete, can_apply, changes and blocked.
2. After approval, submit identical parameters with dry_run=false, expected_revision_id (the preview document_revision_id) and preview_hash.
3. Inspect status=completed and applied_blocks. For partial_or_unconfirmed, stop and read the latest document; earlier writes are not rolled back. Never blindly retry.

Search covers supported body text blocks including text children of tables, not across blocks or the page title. Default selects the first match in API order. Limits: 20 matching blocks, 100 matches, 20 scan pages and 500 KB update data. Incomplete scans or protected matches prevent application. Removing all text from a block is not supported. Preview is also write-gated by policy. Revision checks and upstream collaborative editing do not guarantee multi-block transactional atomicity.

### Delete document blocks by index (v1.0.3)

Use `feishu_delete_document_blocks` to delete contiguous children of one parent with zero-based half-open indices: start_index=1 and end_index=3 deletes the second and third children. Omit parent_block_id for the root page. Indices refer to the parent children array, not the flattened list_document_blocks result.

Preview with document_id, optional parent_block_id, start_index, end_index and dry_run=true (default). Inspect targets, selected_block_ids, direct_count and subtree_count; descendants are also deleted. Confirm with identical range, dry_run=false, expected_revision_id from document_revision_id and preview_hash. Application identity only, write flag and admin policy required. Limits: 50 direct children, 200 total including descendants, 20 scan pages. Direct structural table/grid children are not supported; a whole table block may be selected. status=completed means read-back verification passed; if unconfirmed, inspect the latest document before any retry. This does not delete the document file or provide automatic rollback or atomic delete-and-insert.

## Operations and security

- Only trusted administrators should know the independent passwords. Use least privilege; `ENABLE_WRITE=false` is the default safety ceiling. The operator manages TLS, proxy and egress networking.
- Data volume includes `oauth.json` (MCP OAuth client and hashed-token state), `policy.json` (tool policy), and `user-oauth.enc.json` (AES-256-GCM encrypted personal authorization). Protect the directory and matching configuration. Never edit, print or commit them. Admin password, app ID and platform origin are tied to personal authorization encryption.
- Single instance. Restart preserves persistent authorization but clears incomplete approvals, Admin sessions and telemetry. Use non-root execution, read-only root filesystem, private volumes and dropped capabilities. Independently verify extreme disk-failure recovery.
- Upgrade: stop the service, securely back up the volume and matching configuration, set `IMAGE` to the target pinned version, run `docker compose pull` and `docker compose up -d` (skip pull for local builds). Verify health, Admin, read tools and grants; restore the old image and matching backup if necessary. Do not casually run `docker compose down -v`.
- **Use separate data volumes for Feishu/Lark and different app IDs.** Do not reuse old grants or silently redirect MCP grants to a different app. Back up configuration/state, stop the service, change App ID/Secret, origin and data mount, reconnect clients and personal grants. Switching back needs the matching original configuration and volume; reconnection may still be necessary. Changing Admin password prevents decryption of existing personal authorization; retain backups and plan reauthorization.
- Redact public issue logs. Exclude real accounts, document tokens, access tokens, OAuth client secrets, private IPs, paths and hostnames. Review Git history and author emails before public release; `.gitignore` does not remove historical commits.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| Container restarts, `Unable to decrypt user OAuth store` | Verify original App ID, origin and Admin password; use a separate volume when switching apps and preserve previous grants |
| `21001` or authentication failure | Verify platform, credential copying and app/organization status; contact the platform if unresolved, rather than bypassing access controls |
| `/mcp` returns 401 | Expected when unauthenticated; connect via client OAuth, do not use App Secret as Bearer token |
| OAuth redirect fails | Check external HTTPS origin, all proxy paths and client callback allowlist; check Feishu personal callback separately |
| `99991679` or insufficient scope | Request the correct identity scopes and publish; reauthorize personal grants |
| `40004 no dept authority error` | Configure contacts data access range in addition to API scopes |
| Empty Wiki / Drive | Verify space membership/file access; empty is not necessarily a failure |
| Write tools missing | Check `ENABLE_WRITE=true`, module/tool policies and refresh discovery |
| Personal tools missing | Check personal OAuth flag, Admin password, scopes and exact grant binding |
| Empty document object | Upgrade to v0.12.1+, read `document_text` and verify Docx object token |
| Health succeeds but API fails | `/healthz` checks the process only; use Admin connection check or `feishu_check_connection` |

## Development and testing

```bash
npm ci
npm run docs:check
npm test
npm run test:browser
npm audit --omit=dev
```

`npm test` includes Node.js unit/protocol tests and Microsoft Edge (Playwright) browser regression. Edge must be installed; browser tests use mock identities and local callbacks. Use your own isolated test app and resources for live acceptance.

```text
src/
  server.mjs             MCP HTTP service
  auth.mjs               MCP OAuth provider
  user-oauth.mjs          Personal OAuth
  tools.mjs / user-tools.mjs
  admin.html / admin.css / admin-ui.js / admin.mjs
  policy.mjs             Tool policy and telemetry
  documents.mjs / drive.mjs / wiki.mjs / ...
test/                    Regression tests
Dockerfile
compose.yaml
.env.example
```

## License and contributing

This project uses the [MIT License](LICENSE). Contributions are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md) and [CHANGELOG.md](CHANGELOG.md). Report vulnerabilities privately. Third-party dependencies retain their own licenses.

## GitHub Actions and image publication

CI runs on pushes to main, pull requests targeting main and manual runs: bilingual documentation consistency checks, Node.js/Edge regression, dependency audit, Docker build and isolated smoke test. Publishing a stable GitHub Release with a tag matching package.json (for example v1.0.3) reruns CI and publishes the tested Linux amd64 image to ghcr.io/<owner>/<repository>:1.0.3. The built-in GITHUB_TOKEN is used; no private Docker Hub credential is required. Only exact version tags are published; no automatic latest overwrite or server deployment. After the first release, verify package visibility and repository linkage in GitHub Packages; public pulls require a public package. Before publication, use the local build instructions above. Maintainers should protect main and release tags and enable private vulnerability reporting.
