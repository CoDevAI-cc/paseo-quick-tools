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
- **Paseo Registry**：本插件当前以 git 源分发（`paseo plugin install git:CoDevAI-cc/paseo-quick-tools`），尚未接入 Paseo Registry；如需接入，registry pin 检查与同步流程可参照 `paseo-team-collab` 仓库的 `registry:check` / `registry:sync` 方案实现。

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
  - 所有文档与插件市场截图（`assets/screenshots/`）必须基于 [`preview/`](./preview/) 展示 harness 中 `preview/showcase.tsx` 的**全虚构脱敏数据**重新生成（`node preview/build.mjs` 打包后经本地静态服务 + 无头浏览器截图），严禁直接截取真实生产环境、真实工作区路径、个人目录或未脱敏凭据。

## 4. 发版前检查清单

本仓库暂未提供一键发版脚本，按以下顺序手动执行（`typecheck` 包含根 `tsconfig.json` 与 `preview/tsconfig.json` 双跑）：

```bash
npm ci --ignore-scripts
npm run typecheck
npm test
npm run lint
npm run format:check
npm run pack:check
```

确认 `package.json` 版本与双语 README 版本徽章一致后，按第 1 节打 Tag 并推送。
