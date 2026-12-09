# Changelog / 更新日志

This project uses versioned releases. Dates and private development identifiers are intentionally omitted for historical releases.
本项目使用版本化发布，历史版本仅记录功能变化，不包含私人开发环境信息。

## [Unreleased]

- Document the published GHCR image and add automated bilingual release documentation consistency checks.

- Add an original SVG project mark and reproducible Admin screenshots using only synthetic data.

- Add Chinese and English self-hosting documentation, including Docker Run, Compose, app permissions, personal OAuth and deployment isolation.
- Adopt the MIT license and add contribution and vulnerability reporting guidance.
- Add GitHub Actions regression testing and versioned GHCR image publication on stable releases.
- Harden repository ignore rules and include the license in distributed images.

## [1.0.3]

- Add indexed child-block deletion with subtree preview, revision and preview hash confirmation, bounded range and read-back verification.
- Mark deletion as destructive and write-gated. 109 tools (99 application and 10 personal).

## [1.0.2]

- Preserve unchanged rich-text runs during targeted block edits.
- Add bounded literal document find/replace with preview hash, revision checks and explicit cross-style inheritance.
- Protect comments, mentions, equations and distinct hyperlink boundaries; report partial sequential writes without retrying.
- 108 tool definitions (98 application tools and 10 personal tools).

## [1.0.1]

- Responsive Admin UI with client cards, collapsed inactive clients, spaced actions and grant-specific personal confirmation.
- Add browser regression coverage at desktop and narrow viewport sizes.

## [1.0.0]

- Stable release: atomic private state publication, bounded upstream JSON responses, improved session cleanup and personal token lifecycle.
- Read-only container root filesystem, configuration validation and graceful shutdown.
- Preserve 107 tool definitions and existing authorization state format.

## [0.12.1]

- Fix document body response compatibility across application, Wiki and personal reads.
- Return document_text, document_id, character_count and empty; Wiki retains node metadata.
- Compatibility note: clients consuming the previous content field must use document_text.

## [0.12.0]

- Optional personal read-only OAuth, exact grant binding and encrypted persistence.
- Add ten personal tools covering profile, Drive, document search/read, calendars, Wiki and tasks.

## [0.11.0]

- Independent Admin dashboard, persistent per-module and per-tool permissions, OAuth client revocation and bounded telemetry.

## [0.10.0]

- Bounded file transfer and asynchronous Office import/export.

## [0.9.0]

- Contact reads, internal private groups, rich posts, replies and bounded message history/search.

## [0.8.1] / [0.8.0]

- Sheets workbook and worksheet management, range read/write, batch operations and append.
- Fix single-cell range normalization and spreadsheet token compatibility.

## [0.7.0]

- Calendar and task/tasklist management with explicit update and completion operations.

## [0.6.0]

- Wiki spaces, nodes, tree traversal, Markdown authoring and Drive-to-Wiki migration.

## [0.5.0]

- Base metadata, tables, fields and bounded record operations.

## [0.4.1] / [0.4.0]

- Native document images, mixed Markdown and regional media routing compatibility.

## [0.3.0]

- Drive root, folders, listing, bounded title search, copy and move.

## [0.2.0]

- Native Markdown document creation/append and targeted block editing.

## [0.1.5]

- Region-specific Feishu/Lark API origins and remote OAuth client compatibility.
