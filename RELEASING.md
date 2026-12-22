# 版本与 Tag 发布规范 (Versioning & Release Rules)

本项目遵循语义化版本（SemVer 2.0.0）发布。

## 1. 版本号与 Git Tag 规则

- **`package.json` 版本号**：严格采用 `MAJOR.MINOR.PATCH`（如 `0.1.0`、`0.2.0`），预发布版本使用连字符后缀（如 `0.2.0-rc.1`）。
  - `PATCH`：向后兼容的缺陷修复、文档或视觉微调（如 `v0.1.1`）。
  - `MINOR`：向后兼容的新增功能、RPC 或 UI 增强（如 `v0.2.0`）。
  - `MAJOR`：破坏性协议变更、设置 Schema 不兼容升级或最低运行时跃迁（如 `v1.0.0`）。
- **Git Tag 命名**：统一使用小写 `v` 前缀对应 `package.json` 中的 `version`，即 `vX.Y.Z`（例如 `package.json` 为 `"0.1.0"` 时，Tag 必须为 `v0.1.0`）。
- **提交与标签绑定**：每次发版使用独立的版本提交（如 `chore(release): v0.1.0`），同步更新 `package.json` 与 `README.md` / `README.zh-CN.md` 的版本徽章，并在该提交上打附注标签：

```bash
git tag -a v0.1.0 -m "Release v0.1.0"
git push origin main v0.1.0
```

- **Tag 一致性校验**：推送 `v*` Tag 会自动触发 [`.github/workflows/release.yml`](./.github/workflows/release.yml)，校验 Tag 格式符合 `^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$` 且 `tag === "v" + package.json.version`，通过全量校验后生成 GitHub Release 并附带 `.tgz` 分发包。
- **注册表同步（git 源插件）**：Paseo Registry 对 git 源插件只记录审核通过时的 commit 快照（`artifact.commit`），`getpaseo/plugins` 的 `bump.yml` 仅自动检测 npm 源。为实现发版自动同步，本仓库提供 `npm run registry:sync`（`scripts/sync-paseo-registry.mjs`）：当仓库 Secrets 中配置了具备 fork 与 PR 权限的 `REGISTRY_PR_TOKEN` 时，`release.yml` 会在发版后自动向 `getpaseo/plugins` 提交更新 `plugins/codevai-cc/quick-tools.json` 的 Bump PR；若 `release.yml` 中 `registry:sync` 失败，工作流会输出包含本地补跑命令（`npm run registry:sync -- --tag <tag>`）的 `::warning::`，不会把已发布的 GitHub Release 标为失败。无论是否配置 Token 或 `registry:sync` 是否成功，`release.yml` 均会执行必检 `npm run registry:check`（pin 滞后退出码 `EXIT_PIN_LAG = 2` 时输出 warning，其余非零错误直接阻断，详见 §5）。

## 2. Paseo 兼容性与 Schema 演进规则

- **`requirements.paseo`**：在 [`paseo-plugin.json`](./paseo-plugin.json) 中仅声明经验证的最低 Paseo 版本下限（当前为 `>=0.17.3`），不预设无依据的版本上限。
- **Settings 兼容**：已发布版本的宿主机设置（`quickPromptsSettings`）须保持向后兼容；新增可选字段必须提供 `.catch().default()` 回退，破坏性字段变更须递增 Schema `version` 并编写 `migrate` 迁移逻辑（由 `tests/settings-schema.test.ts` 守卫）。
- **零外部运行时依赖**：所有 `client/`、`server/`、`shared/` 代码仅允许引用 `@getpaseo/plugin*`、`react`、`react-native`、`zod` 与服务端 `node:*` 内置模块（由 `tests/host-modules.test.ts` 自动化守卫）。

## 3. 图标与截图规则

- **图标规范**：
  - `assets/logo.svg`（128×128 矢量图标，用于 README 与文档展示）
  - `assets/logo-mono.svg`（单色矢量图标）
  - `assets/logo.png`（512×512 透明背景 PNG，由 `paseo-plugin.json` 的 `"icon"` 字段引用）
  - 三者须保持视觉同步。
- **截图安全保密**：
  - 所有文档与插件市场截图（`assets/screenshots/`）必须通过 `npm run screenshots`（`scripts/capture-screenshots.mjs`）基于 [`preview/`](./preview/) 展示 harness 中 `preview/showcase.tsx` 的**全虚构脱敏数据**重新生成（rolldown 打包 → 本地静态服务 → 无头 Chrome 截图），严禁直接截取真实生产环境、真实工作区路径、个人目录或未脱敏凭据。

## 4. 发版前检查清单与一键准备

可使用一条命令自动更新 `package.json` 版本与双语 README 徽章、执行全量校验并生成发版提交与附注 Tag（推荐）：

```bash
# 预览将要执行的版本变更（不写文件）
npm run release:prepare -- patch --dry-run

# 自动校验、提交并打 Tag（加 --push 则直接推送触发 release.yml）
npm run release:prepare -- patch --push
```

或手动执行校验（`typecheck` 包含根 `tsconfig.json` 与 `preview/tsconfig.json` 双跑）：

```bash
npm ci --ignore-scripts
npm run typecheck
npm test
npm run lint
npm run format:check
npm run pack:check
```

确认 `package.json` 版本与双语 README 版本徽章一致后，按第 1 节打 Tag 并推送。

## 5. 发版必检：注册表 pin 与宿主机更新（Mandatory）

每次发布 `vX.Y.Z` 后，**必须**执行 `npm run registry:check` 校验 `package.json`、`origin` tag 与 Paseo Registry (`plugins.paseo.sh`) pin 一致性：

```bash
# 1. 必选检查：验证注册表 pin 是否与 Tag 一致（package.json ↔ origin tag ↔ registry artifact.commit）
npm run registry:check

# 2. 不一致时（新 tag 尚未合入 getpaseo/plugins 时必然发生）：
#    必须确认已提交 Bump PR（需 Classic PAT public_repo 权限，或由 CI Secret REGISTRY_PR_TOKEN 自动提交）
npm run registry:sync -- --dry-run
npm run registry:sync -- --tag v0.1.0

# 3. 若未配置自动化 Token，也可在 getpaseo/plugins 审核 PR 中回复目标 ref（如 v0.1.0）请求重新 pin，待上游合入后重跑 npm run registry:check 直至返回 0

# 4. 各宿主机更新并重载
paseo plugin update quick-tools
paseo plugin reload quick-tools
paseo plugin logs quick-tools
```

- 发版后可用 `npm run promo:draft -- --tag vX.Y.Z` 在 `dist/promo/` 生成双语社区公告、社交帖与 Discord webhook 载荷草稿（`dist/` 已被 gitignore，不进入提交）。
- 从 **git 源安装切换为 registry 安装之前**，先运行 `npm run registry:check`；注册表 pin 落后于 Tag 时切换会静默降级。
