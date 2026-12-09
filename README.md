<p align="center"><img src="docs/assets/logo.svg" alt="Feishu MCP project logo" width="112" height="112"></p>

# Feishu / Lark MCP

**简体中文** | [English](README.en.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
![Version](https://img.shields.io/badge/version-1.0.3-blue)
![Node.js](https://img.shields.io/badge/Node.js-24%2B-339933)
![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP-6366f1)
![Docker](https://img.shields.io/badge/Docker-ready-2496ed)
![Tools](https://img.shields.io/badge/tools-109-0d9488)

面向 AI 助手的自托管飞书 / Lark MCP 服务。通过标准 Model Context Protocol（MCP），将云文档、知识库、云盘、电子表格、多维表格、日历、待办、通讯录与消息等能力连接到 ChatGPT、Gemini 及支持相应 OAuth 流程的远程 MCP 客户端。

**默认只读 · 独立管理后台 · 双身份授权 · 单实例部署**

适用于个人或受信任的单一组织管理员自托管，不是多租户 SaaS，也不是飞书、Lark、OpenAI 或 Google 官方产品。

## 目录

- [功能概览](#功能概览)
- [管理后台演示](#管理后台演示)
- [架构与身份](#架构与身份)
- [快速开始](#快速开始)
- [飞书与 Lark 配置](#飞书与-lark-配置)
- [部署方式](#部署方式)
- [环境变量](#环境变量)
- [连接 AI 客户端](#连接-ai-客户端)
- [管理后台与个人授权](#管理后台与个人授权)
- [使用示例与限制](#使用示例与限制)
- [维护与安全](#维护与安全)
- [常见问题](#常见问题)
- [开发与测试](#开发与测试)

## 功能概览

v1.0.3 定义 **109 个工具**：99 个应用身份工具（52 只读、47 写入）及 10 个可选个人身份只读工具。实际可用工具由环境变量、后台策略、客户端授权和上游权限共同决定。

| 模块 | 数量 | 主要能力 |
| --- | ---: | --- |
| 连接检查 | 1 | 验证应用凭据 |
| 云文档 | 11 | 读取正文与块、创建/追加 Markdown、原生图片、富文本查找替换、按索引删除块 |
| 云盘 | 7 | 根目录、列表、标题搜索、文件夹、复制和移动 |
| 知识库 Wiki | 13 | 空间、节点、目录树、创建/编辑/移动节点、文档归档及任务状态 |
| 日历 | 7 | 日历、日程查询及创建、更新 |
| 待办 | 9 | 任务与任务清单、创建、修改、完成/重开 |
| 电子表格 Sheets | 12 | 工作簿、工作表、范围读写、批量操作、追加行 |
| 多维表格 Base | 14 | 表、字段、视图、记录查询与批量写入 |
| 通讯录 | 5 | 部门、子部门、基本成员信息 |
| 群聊与消息 | 12 | 群组搜索及创建、成员列表、消息读取、发送和回复 |
| 文件转换 | 8 | 文件上传下载、Office/Markdown 导入导出、异步状态 |
| 个人身份 | 10 | 个人资料、云盘、文档搜索/读取、日历、Wiki、待办 |

- 远程 Streamable HTTP；官方 MCP SDK，OAuth 动态客户端注册、授权码 + PKCE、刷新与撤销。
- 独立 Admin 页面：按模块/单工具控制读写、管理客户端与个人授权、连接检查、有限调用日志。
- 通过 OpenAPI 生成原生 Markdown 标题、列表、表格、图片与格式化内容，不依赖浏览器自动化。
- 不提供删除整个文件、文档或其他资源的接口；正文块删除须经预览确认。不提供任意 URL 请求、通用本地文件读取或个人身份写入工具。

## 管理后台演示

以下为 v1.0.3 实际 Admin 前端的本地演示截图。账号、授权、调用统计及时间均为虚构数据，并非真实服务或真实飞书账户。

### 工具权限与运行概览

![管理后台工具权限与运行概览](docs/assets/admin-overview.png)

### MCP 客户端管理

![ChatGPT 与 Gemini 客户端授权管理](docs/assets/admin-clients.png)

### 个人身份授权

![独立个人授权卡片及对应的待确认状态](docs/assets/admin-authorization.png)

安装项目开发依赖及 Microsoft Edge 后，执行 `npm run docs:screenshots` 可在本地重新生成演示截图。脚本仅加载真实前端文件和虚构数据，不读取生产配置，不请求飞书 API。项目标识为原创 SVG，与飞书/Lark 官方标识无关。

## 架构与身份

```mermaid
flowchart LR
    A["ChatGPT / Gemini / MCP Client"] -->|"HTTPS + MCP OAuth"| B["MCP Server"]
    C["Administrator"] -->|"Independent admin session"| B
    B -->|"tenant_access_token"| D["Feishu / Lark OpenAPI"]
    B -->|"Explicit personal OAuth (read only)"| D
    B --> E["Private persistent state"]
```

| 授权 | 用途 | 如何获得 |
| --- | --- | --- |
| MCP OAuth | 允许 AI 客户端调用服务 | 客户端关联时输入 `MCP_OWNER_PASSWORD` |
| 应用身份 | 操作应用有权访问的资源 | 服务端以 App ID / Secret 获取 `tenant_access_token` |
| 可选个人 OAuth | 读取指定用户有权访问的资源 | Admin 中单独授权并确认，获取 `user_access_token` |

MCP OAuth 与个人 OAuth 是两套独立流程。应用身份不是用户身份：API Scope 不等于具体资源权限。个人工具不会静默回退到应用身份，个人授权绑定到确切的 MCP 客户端 grant，不全局共享。

## 快速开始

1. 创建对应平台的企业自建应用，取得 App ID / Secret。
2. 开通需要的应用权限，按需启用机器人，配置资源访问范围并发布应用。
3. 准备 Docker 主机、自己的 HTTPS 域名和本项目源码。
4. 按下文创建 `.env`，拉取公开镜像（或从源码构建），通过 Docker Run 或 Compose 启动。
5. 配置 HTTPS 反向代理，检查 `/healthz`，关联 AI 客户端。
6. 如需个人身份，额外配置用户权限及 OAuth 回调，在 Admin 中确认绑定。

先只读运行，用独立测试资源验证，再逐步启用写入。示例部署域名与标识为占位信息，GHCR 地址为实际公开镜像；没有预配置的公共 MCP 服务。

## 飞书与 Lark 配置

### 1. 创建应用

| 平台 | 开发者后台 | `FEISHU_API_BASE_URL` |
| --- | --- | --- |
| 中国大陆飞书 | [飞书开放平台](https://open.feishu.cn/app) | `https://open.feishu.cn` |
| 国际版 Lark | [Lark Developer Console](https://open.larksuite.com/app) | `https://open.larksuite.com` |

创建**企业自建应用**，填写应用名称、描述，在「凭证与基础信息」获取 App ID 和 App Secret。两平台凭据不可混用。切勿把 App Secret 放入 AI 客户端、公开仓库、截图或聊天。

使用群组及消息功能时，在「添加应用能力」启用机器人（Bot）。本服务主动调用服务端 API，不要求配置事件订阅、消息回调、网页应用或公开机器人 Webhook。

### 2. 应用身份权限（Tenant Permissions）

在「权限管理」中为实际使用的功能申请**应用身份**权限。以下为常见 Scope Key 或权限类别，是配置起点而非所有租户、所有接口通用的固定全集。具体以对应官方 API 的权限要求、控制台可申请项为准。优先使用细粒度只读权限，确需写入才增加写权限。

| 模块 | 读取权限示例 | 写入权限示例 / 说明 |
| --- | --- | --- |
| Docx | `docx:document:readonly` | `docx:document`、`docx:document.block:convert`；图片 `docs:document.media:upload` |
| 云盘 | `drive:drive:readonly`、`space:document:retrieve` | `space:folder:create`、`docs:document:copy`、`space:document:move`；按需 `drive:drive` |
| Wiki | `wiki:wiki:readonly` | `wiki:wiki`；正文和归档另需 Docx/Drive 权限 |
| 日历 | `calendar:calendar:readonly`、`calendar:calendar.event:read` | `calendar:calendar` 或日历/日程创建更新细粒度权限 |
| 待办 | `task:task:read`、`task:tasklist:read` | `task:task:write`、`task:tasklist:write` |
| Sheets | `sheets:spreadsheet:readonly` | `sheets:spreadsheet` 或工作表/单元格细粒度权限 |
| Base | `bitable:app:readonly` | `bitable:app` 或表、字段、记录细粒度权限 |
| 通讯录 | 搜索部门、部门成员、用户基本信息的读取权限 | 不需要通讯录写权限；另配置通讯录数据范围 |
| 群聊与消息 | `im:chat:read` / `im:chat:readonly`、`im:chat.members:read`、`im:message:readonly`；完整群历史按需 `im:message.group_msg` | `im:chat:create`、`im:message:send_as_bot`；回复按 API 要求 |
| 文件转换 | `drive:file:download`、对应文档读权限 | `drive:file:upload`、`docs:document.media:upload`、`docs:document:import`、`docs:document:export` |

权限可能调整、下线或需要管理员审核，不要批量申请不需要的权限。参考 [飞书 API 权限说明](https://open.feishu.cn/document/home/introduction-to-scope-and-authorization/overview)、[Lark API scopes](https://open.larksuite.com/document/server-docs/getting-started/overview-of-app-scopes)。

### 3. 配置资源访问权限

- **通讯录**：在权限管理的「通讯录数据权限范围」选择需要访问的部门或成员；管理员也可在企业管理后台配置。只有明确需要才授予全部成员。应用可用范围不等于数据访问范围。
- **云文档、云盘、Sheets、Base**：通过目标资源的共享/协作设置按平台支持方式授权应用或机器人查看、编辑。应用创建的文件可能在应用云空间，不一定出现在个人云盘。
- **Wiki**：创建独立测试知识空间，在飞书客户端创建内部聊天群并添加应用机器人；在知识空间设置的成员管理中添加该群为所需角色（完整创建、移动等验收可使用独立测试空间的管理员权限）。如果空间策略不允许，使用官方空间成员流程。`feishu_create_chat` 创建应用私有内部群，不自动邀请用户或设置 Wiki 权限。
- **群聊**：机器人须加入目标群并具备消息读取或发送权限。全群历史权限属敏感权限，按需申请。
- **日历与任务**：应用身份只访问应用或显式授权的资源。个人资源使用可选个人只读工具。

参考 [应用数据权限配置](https://open.larksuite.com/document/home/introduction-to-scope-and-authorization/configure-app-data-permissions)、[云文档概述](https://open.feishu.cn/document/server-docs/docs/docs-overview)、[Wiki 授权示例](https://open.feishu.cn/community/articles/7293415563448238084)。

### 4. 可选：用户身份权限（User Permissions）

仅使用应用身份可跳过本节。启用个人 OAuth 时，在「权限管理」切换到**用户身份权限**，按需添加：

| Scope | 对应个人能力 |
| --- | --- |
| `contact:user.base:readonly` | 基本个人资料 |
| `docx:document:readonly` | Docx 正文 |
| `drive:drive:readonly` | 云盘列表 |
| `search:docs:read` | 用户可访问的文档搜索 |
| `calendar:calendar:readonly` | 日历列表 |
| `calendar:calendar.event:read` | 日程列表 |
| `wiki:wiki:readonly` | 知识空间及节点 |
| `task:task:read` | 待办 |
| `task:tasklist:read` | 相关任务清单权限（按需） |
| `offline_access` | 刷新令牌，由服务自动加入授权请求 |

建议先开通资料、文档与云盘三项，再扩展其他权限。在「安全设置 / 安全域名 / 重定向 URL」中添加完全一致的 URL：

```text
https://mcp.example.com/admin/user/callback
```

将域名替换成自己的 `PUBLIC_BASE_URL`，保留路径。这是飞书/Lark 个人 OAuth 回调，**不是** MCP URL，也不是 ChatGPT/Gemini 的回调。参考 [飞书访问凭证及回调配置](https://open.feishu.cn/document/server-docs/api-call-guide/calling-process/get-access-token)。

### 5. 发布应用

进入「版本管理与发布」，创建版本，设置应用可用范围、提交发布并完成管理员审核。新增权限、机器人能力、应用可用范围等变更后按要求重新发布。个人权限扩展后还需在 Admin 内重新授权每个对应 grant，旧令牌不会自动获得新权限。

参考 [发布与审核自建应用](https://open.feishu.cn/document/best-practices/intro-to-custom-app-review)。

## 部署方式

### 公共准备：环境文件与镜像

以下 Linux shell 命令均在源码目录执行。要求 Docker Engine 与 Compose v2 或兼容版本。

```bash
cp .env.example .env
chmod 600 .env
# Generate two independent random passwords locally.
openssl rand -hex 32
openssl rand -hex 32
```

编辑 `.env`，替换所有占位值为自己的配置。不要提交此文件。以下为应用身份 + 可选 Admin 示例：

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

推荐直接拉取已发布的 Linux amd64 GHCR 镜像（无需登录）：

```bash
docker pull ghcr.io/tuutoo/feishu-mcp:1.0.3
```

也可从源码构建本地镜像，将 `IMAGE` 改为 `feishu-mcp:1.0.3`（Docker Run 同时替换命令最后的镜像名）：

```bash
docker build -t feishu-mcp:1.0.3 .
```

如需在远程主机或 Stack 中拉取，可自行发布到受控镜像仓库：

```bash
docker tag feishu-mcp:1.0.3 registry.example.com/your-org/feishu-mcp:1.0.3
docker login registry.example.com
docker push registry.example.com/your-org/feishu-mcp:1.0.3
```

修改 `IMAGE` 指向实际可拉取的镜像。示例仓库不是已发布镜像；不要使用未知第三方镜像或把凭据写进 Dockerfile。

### 方式 A：Docker Run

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

`docker run --env-file` 使用不带引号、不带 `export` 的单行 `KEY=value`。修改 `.env` 后重建容器，不要删除数据卷。`MCP_PORT` 仅用于 Compose，Docker Run 修改 `-p` 的宿主端口。

### 方式 B：Docker Compose / Stack

仓库自带 [compose.yaml](compose.yaml)，含持久化命名卷、只读根文件系统、安全选项、健康检查。使用默认公开镜像的 `.env` 后：

```bash
# Published image
docker compose config --quiet
docker compose pull
docker compose up -d
docker compose ps
curl -fsS http://127.0.0.1:8787/healthz
```

如果使用本地构建镜像，将 `IMAGE` 改为 feishu-mcp:1.0.3，然后：

```bash
docker compose up -d --pull never
docker compose ps
```

Portainer、Dockhand 等 Docker Stack 管理器：

1. 新建 Stack，名称可为 `feishu-mcp`，粘贴仓库 `compose.yaml`。
2. 在 Stack 环境变量界面导入或逐个填写 `.env.example` 的变量，替换为自己的值。`IMAGE` 须在目标主机已构建或能从镜像仓库拉取。
3. 确认管理器支持变量插值，凭据保存在私有环境配置，不提交真实 `.env`。
4. 部署后检查 Healthy、`/healthz` 和 Admin 连接检查。

若用宿主目录替代命名卷，在 Linux 先创建独立私有目录（镜像以 UID/GID 1000 的 node 用户运行）：

```bash
sudo install -d -m 700 -o 1000 -g 1000 /srv/feishu-mcp/data
```

将 volume 改为 `/srv/feishu-mcp/data:/app/data`。Docker Run 和 Compose 二选一，不要同时启动同名容器、共享状态目录或争用端口。仅支持单实例；Compose 命名卷通常带项目名前缀。

### 方式 C：本地 Node.js 开发

要求 Node.js 24+ 和 npm，Windows/Linux 均可：

```bash
npm ci
npm run setup
# Edit .env locally before starting.
npm start
```

`npm run setup` 仅在不存在 `.env` 时生成环境文件及 Owner 密码，其他值手工填写。本地测试可使用 `PUBLIC_BASE_URL=http://127.0.0.1:8787`，默认监听 `127.0.0.1:8787`，状态在 `data/`；真正远程客户端需要可访问的 HTTPS 地址。

### HTTPS 反向代理 / Cloudflare Tunnel

`PUBLIC_BASE_URL` 必须是外部访问的完整 origin（协议、主机及可选端口，无路径、查询、片段）。容器内可用 HTTP，由代理终止 TLS。

Nginx 示例（放入已有 HTTPS server 块）：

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

Cloudflare Tunnel：将自己的域名指向宿主机 `http://127.0.0.1:8787`。如 cloudflared 在另一个容器中，使用专用共享 Docker 网络，指向 `http://feishu-mcp:8787`，不要把另一个容器的 localhost 当成 MCP 服务。代理整个服务（不仅 `/mcp`），不要在机器客户端访问的 OAuth 端点叠加交互式登录。不要直接暴露公网 8787 端口。

| URL | 用途 |
| --- | --- |
| `https://mcp.example.com/healthz` | 进程健康（不是上游权限检查） |
| `https://mcp.example.com/mcp` | 需认证的 MCP Streamable HTTP |
| `https://mcp.example.com/admin/` | 独立 Admin（需启用） |
| `https://mcp.example.com/admin/user/callback` | 个人 OAuth 回调，无需手工打开 |

## 环境变量

| 变量 | 必需 / 默认 | 说明 |
| --- | --- | --- |
| `APP_ID` | 必需 | 自建应用 ID |
| `APP_SECRET` | 必需 | 自建应用密钥 |
| `FEISHU_API_BASE_URL` | 飞书默认 | 仅接受 `https://open.feishu.cn` 或 `https://open.larksuite.com` |
| `PUBLIC_BASE_URL` | 生产必需 | 外部 HTTPS origin；本地可用 loopback HTTP |
| `MCP_OWNER_PASSWORD` | 必需 | MCP 客户端授权密码，至少 32 字符 |
| `ADMIN_PASSWORD` | 默认空 | 独立管理密码，至少 32 字符且不同于 Owner；空禁用 Admin |
| `ENABLE_WRITE` | `false` | `true` 才允许应用写工具；后台策略不能突破此上限 |
| `ENABLE_USER_OAUTH` | `false` | 可选个人只读 OAuth，需要独立 Admin 密码及 Scope |
| `USER_OAUTH_SCOPES` | 默认空 | 空格分隔受支持只读 Scope；自动加入 `offline_access` |
| `IMAGE` | Compose 必需 | 本地或私有仓库版本化镜像 |
| `MCP_PORT` | `8787` | Compose 宿主端口 |
| `HOST` / `PORT` | `127.0.0.1` / `8787` | 监听地址/端口；容器中 HOST 为 0.0.0.0 |
| `STATE_PATH` | `data/oauth.json` | Docker 固定为 `/app/data/oauth.json` |
| `POLICY_PATH` | 状态文件同目录的 `policy.json` | 可选高级配置，须为可写私有路径；Compose 定制时需显式传入 |

启用个人身份最小示例（Admin 密码须非空且独立）：

```dotenv
ENABLE_USER_OAUTH=true
USER_OAUTH_SCOPES=contact:user.base:readonly docx:document:readonly drive:drive:readonly
```

已在平台批准完整用户权限后，可按需扩展：

```dotenv
USER_OAUTH_SCOPES=contact:user.base:readonly docx:document:readonly drive:drive:readonly search:docs:read calendar:calendar:readonly calendar:calendar.event:read wiki:wiki:readonly task:task:read task:tasklist:read
```

配置后重建容器，仅修改环境变量不会授予上游权限。

## 连接 AI 客户端

### ChatGPT

账号/工作区须支持自定义 MCP 应用。按 [官方连接指南](https://help.openai.com/zh-hans-cn/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) 打开应用配置页面（若界面要求则开启开发者模式），创建自定义应用：

- 名称：Feishu MCP（可自定义）。
- MCP URL：`https://mcp.example.com/mcp`。
- 认证：OAuth，动态客户端注册；无需在客户端输入飞书 App Secret。
- 在服务授权页输入 `MCP_OWNER_PASSWORD`，完成跳转，刷新工具列表，调用 `feishu_check_connection`。

### Gemini

在支持自定义远程 MCP 的 Gemini 客户端/工作区内，新建 MCP 连接，填写同一 URL，选择 OAuth，通过服务授权页关联。功能入口及可用性取决于版本、账号和组织策略，并非所有 Gemini 客户端都支持。

服务允许已知官方 ChatGPT 回调 `/connector_platform_oauth_redirect`、`/connector/oauth/...` 及指定 Google `oauth-redirect*.googleusercontent.com` 域名和路径，准确规则见 [src/auth.mjs](src/auth.mjs)。仅本地测试允许 loopback HTTP 回调。不要关闭回调校验以适配其他客户端。

## 管理后台与个人授权

### Admin

设置 `ADMIN_PASSWORD`，访问 `https://mcp.example.com/admin/`，使用独立 Admin 密码登录。

- 检查上游应用凭据、版本、工具数量和运行时间。
- 按模块/单工具启停，保存后对后续请求生效；写入受 Docker 总开关限制。
- 查看客户端、撤销 MCP 授权、查看个人状态与令牌到期/最近刷新时间。
- 最近 200 条调用日志仅记录工具名、时间、耗时及结果，不在此遥测中保存参数、正文、令牌或原始 API 错误；重启清零。

启用工具数只代表服务策略许可，不保证上游已开通全部 API 权限。

### 绑定个人身份

1. 按前文配置并发布用户权限及回调 URL，启用个人 OAuth。
2. 先在 AI 客户端完成 MCP OAuth。
3. 登录 Admin，找到目标客户端和授权指纹，点击「授权个人身份」或「重新授权」。
4. 在官方飞书/Lark 页面登录并同意，返回 Admin，在**对应授权卡片**核对账号、权限和目标客户端，再点击「确认绑定个人身份」。
5. 刷新客户端工具列表，调用 `feishu_user_status`、`feishu_user_profile`。

10 个个人工具：`feishu_user_status`、`feishu_user_profile`、`feishu_user_list_files`、`feishu_user_search_documents`、`feishu_user_read_document`、`feishu_user_list_calendars`、`feishu_user_list_calendar_events`、`feishu_user_list_wiki_spaces`、`feishu_user_list_wiki_nodes`、`feishu_user_list_tasks`。

每条 grant 独立绑定。解除个人绑定不会撤销 MCP 客户端连接；撤销 MCP grant 会阻断其个人访问。新增 Scope 后需重新授权。刷新按需发生，不是后台定时任务；如需撤销上游授权，请在飞书/Lark 官方页面操作。

## 使用示例与限制

在已关联的 AI 客户端中直接提问（写入需 `ENABLE_WRITE=true` 及对应上游权限）：

| 示例 | 工具 |
| --- | --- |
| 检查飞书连接 | `feishu_check_connection` |
| 创建 Markdown 项目周报并追加总结 | `feishu_create_document_markdown`、`feishu_append_document_markdown` |
| 查找知识空间并列出目录树 | `feishu_list_wiki_spaces`、`feishu_get_wiki_tree` |
| 读取正文及当前版本 | `feishu_read_document`、`feishu_get_document_info` |
| 查询电子表格 A1:C10、追加行 | `feishu_read_sheet_range`、`feishu_append_sheet_rows` |
| 查找 Base 记录、更新指定字段 | `feishu_search_records`、`feishu_update_record` |
| 列出我的日历及待办 | `feishu_user_list_calendars`、`feishu_user_list_tasks` |
| 搜索指定群消息关键词 | `feishu_search_chat_messages` |

- 正文读取返回 `document_text`、`document_id`、`character_count`、`empty`，Wiki 另含节点信息。v0.12.1 起不再用旧 `content` 字段。大文档按块分页；个人工具目前仅提供纯文本读取。
- Markdown 每次最多 100000 字符及 1000 转换块；最多 4 张图片，每张 2 MiB（PNG/JPEG/GIF/WebP）。远程图片仅公开 HTTPS DNS 名称，禁止私网及重定向。无自动附件桥接；部分失败检查 `image_status`，不要重复插入整篇。
- Wiki 节点 token 不等于底层文档 token。移动/归档改变原资源位置和潜在继承权限，并非复制。空间创建及成员授权在飞书/Lark 完成。
- 应用云盘是标题遍历；Wiki 树最多深度 10、30 页、200 节点；消息搜索限定一个群、10 页、30 匹配。检查 `complete`、`stop_reason`、分页 token。
- 日历查询最多 90 天，时间戳需明确 UTC 偏移。Sheets 使用 sheet ID + A1 范围（如 `sheet_example!A1:C10`），批量最多 20 范围、10000 单元格、500 KB；覆盖写入替换原值。Base 批量最多 100 条记录、500 KB。
- 文件上传最大 2 MiB；普通下载每段最多 350000 字节，导出下载最多 350000 字节。支持 DOC/DOCX/MD/TXT、XLS/XLSX/CSV 导入及 DOCX/PDF、XLSX/CSV 等导出，具体受上游支持限制。查询异步任务状态后下载，不保证无损 Office 往返。
- 上游 JSON 16 MiB、MCP JSON 结果 500000 字符、认证请求体 3 MiB 上限。过大请缩小页/范围。写入不自动重试；超时或部分失败先检查资源现状。
- 模拟测试不替代实际资源、权限、令牌自然到期刷新及客户端兼容性验收。并非所有 API 和客户端组合均经过真实生产测试。

### 保留富文本的查找替换（v1.0.2）

使用应用身份的 Docx 编辑权限，开启 ENABLE_WRITE。旧工具 feishu_replace_document_block_text 仍接受完整 expected_text/new_text 及文档版本，自动保留未修改部分的样式。对于跨不同样式的匹配，默认拒绝；显式 style_policy=first 才继承首段样式。不同链接边界、包含 @、公式、评论的块不修改。推荐使用新的 feishu_find_replace_document_text 进行精确、区分大小写的字面查找。

1. 传 document_id、find_text、replace_text、replace_all=true、dry_run=true（默认预览）；检查 complete、can_apply、changes 和 blocked。
2. 确认后以同样参数传 dry_run=false、expected_revision_id（预览的 document_revision_id）与 preview_hash。
3. 核对 status=completed 和 applied_blocks。若 partial_or_unconfirmed，停止并读取最新文档；此前成功的写入不会回滚，不要盲目重试。

查找仅限受支持的正文文本块（包含表格中的文本子块），不跨块、不修改页标题。默认仅首个匹配（API 返回顺序）。每次最多 20 个匹配块、100 处匹配、20 页扫描和 500 KB 更新数据；扫描未完成或匹配块受保护时不执行。不能删除整个块的全部文字。预览工具也受写入开关与策略控制。版本检查与上游协同编辑机制不能保证多块事务原子性。

### 按索引删除文档块（v1.0.3）

使用 `feishu_delete_document_blocks` 删除同一父块下连续子块，索引从 0 开始、左闭右开，例如 start_index=1、end_index=3 删除第 2、3 个子块。parent_block_id 省略时为文档根块；索引不是 list_document_blocks 的全局扁平索引，而是父块 children 数组中的位置。

先传 document_id、可选 parent_block_id、start_index、end_index、dry_run=true（默认），检查 targets、selected_block_ids、direct_count、subtree_count。选中块的所有子孙块也会删除。确认后以相同范围传 dry_run=false、expected_revision_id（预览的 document_revision_id）和 preview_hash。仅允许应用身份且开启写入，受后台策略控制。单次最多 50 个直接子块、200 个含子孙的块、20 页扫描，不允许直接删除表格或网格的结构子项；可删除整个表格块。返回 status=completed 表示已重新读取文档验证，unconfirmed 时请重新读取并检查，不要盲目重试。不会删除整个文档文件；不提供自动回滚或原子删除后插入。

## 维护与安全

- 仅受信任管理员掌握独立密码，遵循最小权限。`ENABLE_WRITE=false` 是默认安全上限；部署者负责 TLS、代理及出站网络。
- 数据卷包含 `oauth.json`（MCP OAuth 客户端及哈希令牌状态）、`policy.json`（工具策略）、`user-oauth.enc.json`（AES-256-GCM 加密个人授权）。整个目录及匹配配置须私有，不直接编辑、打印或提交。Admin 密码、应用 ID 和平台域名参与个人授权加密。
- 单实例。重启保留持久授权但清除未完成授权、Admin 会话及遥测。使用非 root、只读根文件系统、私有数据卷、去除 capabilities。极端磁盘故障恢复需自行验证。
- 升级：停止服务，安全备份数据卷与匹配配置，修改 `IMAGE` 为目标固定版本，`docker compose pull`、`docker compose up -d`（本地镜像跳过 pull）。检查健康、Admin、只读工具及授权；必要时恢复旧镜像及匹配备份。不要随意 `docker compose down -v`。
- **飞书 / Lark、不同应用 ID 使用独立数据卷。** 不复用旧授权或让旧 MCP grant 静默访问新应用。切换时备份旧配置/状态、停止服务、更新 App ID/Secret、origin、数据挂载、重新关联及个人授权。切回原应用需恢复匹配配置与旧卷，可能仍需重新连接。更换 Admin 密码会使旧个人授权文件无法解密，需保留备份并计划重新授权。
- 公共 Issue 仅贴脱敏日志，不包含真实账号、文档 token、访问令牌、OAuth client secret、内部 IP、路径、域名。发布前检查 Git 历史及作者邮箱；`.gitignore` 不会清除历史提交。

## 常见问题

| 现象 | 处理方式 |
| --- | --- |
| 容器反复重启，`Unable to decrypt user OAuth store` | 检查原 App ID、origin、Admin 密码；切换应用时使用独立卷，保留旧授权 |
| `21001` 或认证失败 | 核对凭据平台、复制准确性、应用与组织状态；仍失败请联系开放平台，不绕过访问控制 |
| `/mcp` 返回 401 | 未认证保护正常；通过客户端 OAuth 关联，不用 App Secret 作 Bearer token |
| OAuth 跳转失败 | 检查外部 HTTPS origin、代理所有路径、客户端回调 allowlist；个人授权另查飞书回调 |
| `99991679` 等权限不足 | 按 API 申请正确身份 Scope 并发布；个人需重新授权 |
| `40004 no dept authority error` | 配置通讯录数据权限范围，而非只开 API Scope |
| Wiki / 云盘为空 | 检查实际空间成员/文件访问权限，空列表不一定是故障 |
| 写工具缺失 | 检查 `ENABLE_WRITE=true`、模块及工具策略，刷新工具发现 |
| 个人工具缺失 | 检查个人 OAuth 开关、Admin 密码、Scope、确切 grant 绑定 |
| 正文为空对象 | 升级 v0.12.1+，读取 `document_text`；核对 Docx object token |
| Health 正常但 API 失败 | `/healthz` 只检查进程；Admin 连接检查或 `feishu_check_connection` 验证上游 |

## 开发与测试

```bash
npm ci
npm run docs:check
npm test
npm run test:browser
npm audit --omit=dev
```

`npm test` 包含 Node.js 单元/协议测试及 Microsoft Edge（Playwright）浏览器回归；浏览器测试需要安装 Edge，使用模拟身份和本地回调。真实业务验收应使用自己的独立测试应用及资源。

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

## 开源与贡献

本项目采用 [MIT License](LICENSE)。欢迎通过 Issue/PR 贡献，请阅读 [贡献指南](CONTRIBUTING.md)、[安全策略](SECURITY.md) 和 [更新日志](CHANGELOG.md)。安全漏洞请私下报告。第三方依赖遵循各自许可证。

## GitHub Actions 与镜像发布

CI 在 main 分支推送、针对 main 的 PR 及手动运行时执行双语文档一致性检查、Node.js/Edge 测试、依赖审计、Docker 构建和隔离冒烟测试。创建并发布正式 GitHub Release（标签须与 package.json 一致，例如 v1.0.3）后，发布流程重新执行 CI，并将已测试的 Linux amd64 镜像推送至 ghcr.io/<owner>/<repository>:1.0.3。使用内置 GITHUB_TOKEN，不需要私人 Docker Hub 密钥。仅发布精确版本标签，不自动覆盖 latest，不自动部署服务器。首次发布后在 GitHub Packages 中确认镜像可见性和仓库关联；公开拉取需要将包设为公开。尚未发布时按上述本地构建步骤部署。维护者应保护 main 和发布标签，并启用私密漏洞报告。
