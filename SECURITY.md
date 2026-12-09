# 安全策略 / Security policy

## 中文

### 支持范围

优先维护最新稳定版本。旧版本不承诺长期安全修复；建议及时升级。项目是单一受信任管理员的自托管服务，不提供多租户安全保证。

### 私下报告漏洞

公开仓库启用 GitHub Private Vulnerability Reporting 后，请使用仓库 Security → Report a vulnerability 提交私密报告。若该入口尚未启用，请先通过不含漏洞细节的普通 Issue 请求维护者提供私密报告渠道。不要在公开 Issue、PR 或讨论中披露未修复漏洞、利用细节或真实敏感数据。

建议提供：受影响版本、部署模式、影响范围、最小复现、预期/实际结果、脱敏日志，以及可能的修复建议。请只测试自己拥有或明确获准的环境，使用虚构凭据与隔离测试资源。维护者将根据实际能力确认和修复，不承诺固定响应时限。

### 部署边界

- 默认只读；按需启用写入及个人 OAuth。API Scope 和具体资源权限均遵循最小权限。
- 使用 HTTPS、独立强密码、非 root、私有数据卷及单实例；保管完整配置和状态备份。
- 切换应用或平台时使用独立数据卷；不要复用旧授权。
- 不公开真实凭据、令牌、个人账号、文档标识、内部地址或日志。若疑似泄露，立即撤销受影响授权、轮换相应凭据，并按 README 的备份与重新授权流程处理。
- 不提供针对任意目标的安全测试服务；请勿绕过平台访问控制。

## English

### Supported versions

Security maintenance prioritizes the latest stable release. Older versions have no long-term support guarantee; upgrade promptly. This is a self-hosted, single-trusted-owner service, not a multi-tenant security product.

### Report privately

Once the public repository enables GitHub Private Vulnerability Reporting, use Security → Report a vulnerability. If unavailable, open an issue without vulnerability details asking for a private reporting channel. Do not disclose unpatched vulnerabilities, exploit details or sensitive data in public issues, pull requests or discussions.

Include the affected version, deployment mode, impact, minimal reproduction, expected/actual behavior, redacted logs and suggested remediation if available. Test only systems you own or have explicit authorization to test, using synthetic credentials and isolated resources. Maintainers will triage as capacity permits; no fixed response SLA is promised.

### Deployment boundaries

- Read-only by default; enable writes and personal OAuth only as needed. Apply least privilege to API scopes and resource access.
- Use HTTPS, independent strong passwords, non-root execution, private volumes and a single instance. Protect complete configuration and state backups.
- Separate volumes when changing applications or platforms; do not reuse old grants.
- Never publish real credentials, tokens, identities, document identifiers, private addresses or logs. If exposure is suspected, revoke affected grants, rotate relevant credentials and follow the README backup and reauthorization procedure.
- Do not bypass upstream access controls or test arbitrary third-party systems.

GitHub: [Privately reporting a security vulnerability](https://docs.github.com/en/code-security/security-advisories/working-with-repository-security-advisories/privately-reporting-a-security-vulnerability)
