# 贡献指南 / Contributing

## 中文

欢迎提交 Bug 报告、文档修订、测试与功能改进。先阅读 [README](README.md) 和 [安全策略](SECURITY.md)。

1. Fork 公开仓库并从 main 创建分支。安装 Node.js 24+ 和 Microsoft Edge。
2. 运行 npm ci、npm test；浏览器测试可单独用 npm run test:browser。检查 npm audit --omit=dev。Docker 改动运行镜像构建和隔离冒烟测试。
3. 使用虚构配置、Mock API、独立测试目录；真实业务验收仅使用自己有权限的资源。
4. 增加工具时补充输入验证、权限策略、读写/破坏性标注、错误处理、分页上限及回归测试。写操作不盲目重试。避免隐式身份回退。
5. 每次版本变更必须同步中英文 README、CHANGELOG、环境样例和受影响的截图、部署说明。运行 npm run docs:check；详见 [仓库发布规范](AGENTS.md)。新增代码注释使用英文。
6. 提交聚焦的 PR，说明动机、复现方式、影响、测试结果及兼容性。不要附带环境文件、私人 Git 历史、密钥、令牌、真实账号或部署信息。

安全漏洞请按 [SECURITY.md](SECURITY.md) 私下报告。贡献者应有权提交贡献，并同意其贡献按项目 [MIT License](LICENSE) 分发。

## English

Bug reports, documentation corrections, tests and feature improvements are welcome. Read the [README](README.en.md) and [security policy](SECURITY.md) first.

1. Fork the public repository and branch from main. Install Node.js 24+ and Microsoft Edge.
2. Run npm ci and npm test; use npm run test:browser for browser tests separately. Review npm audit --omit=dev. For Docker changes, build and run the isolated smoke test.
3. Use synthetic configuration, mock APIs and isolated test directories. Live acceptance must use resources you are authorized to access.
4. New tools need input validation, policy classification, read/write/destructive annotations, error handling, pagination limits and regression tests. Never blindly retry mutations or silently fall back to another identity.
5. Every version change must update both READMEs, CHANGELOG, environment examples and affected screenshots/deployment guidance. Run npm run docs:check; see [release instructions](AGENTS.md). Write new code comments in English.
6. Open a focused PR explaining motivation, reproduction, impact, tests and compatibility. Never attach real env files, private Git history, keys, tokens, accounts or deployment details.

Report vulnerabilities privately following [SECURITY.md](SECURITY.md). Contributors must have the right to submit their contributions and agree to distribute them under the project's [MIT License](LICENSE).
