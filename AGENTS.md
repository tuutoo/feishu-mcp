# Repository instructions / 仓库规范

## Release documentation (required)

- Every new version must update all affected documentation in the same change: README.md (default Chinese), README.en.md, CHANGELOG.md, environment examples and deployment commands.
- Keep package/server versions, badges, module counts, tool names and the read/write split consistent with the implementation. Document new or changed inputs, permissions, limits, safety behavior, compatibility and migration steps in both languages.
- Update synthetic Admin screenshots when the UI or visible tool totals change. Never capture production accounts or authorization information.
- Run npm run docs:check and npm test before committing or tagging; CI and the release workflow must pass. Review semantic documentation changes manually as well; automated checks are not exhaustive.
- Verify the versioned GHCR image after publication. Keep tags immutable; use a new version for runtime changes and a normal documentation commit for docs-only corrections.
- Never publish personal deployment information, credentials, state files or private Git history. Use synthetic examples and English comments in new code.

## 发布文档（强制）

每次发布新版本，必须在同一次变更中同步所有受影响的中英文 README、CHANGELOG、环境变量样例及部署命令；核对版本号、工具总数和模块数量。新增或变更的接口参数、权限、限制、安全行为、兼容性与迁移说明必须双语同步。界面或可见工具数量变化时更新虚构数据截图。发布前运行 npm run docs:check 和 npm test，并人工复核文档语义；CI 失败不得发布镜像。不得公开任何私人部署信息或授权数据。
