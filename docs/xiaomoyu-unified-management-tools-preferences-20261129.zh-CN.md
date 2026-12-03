# 统一记忆管理、工具入口与偏好上下文

本阶段在 `codex/agent-memory-lifecycle-20261129` 独立工作树实施。基线 `4726f12a`。本地接入点与验收已覆盖本轮三项目标；生产启动文件、线上配置和正在运行的 QQ 验收环境没有变动。

## 一条装配链路

装配函数：`apps/api/src/agent-unified-architecture.mjs` 的 `createUnifiedAgentArchitecture`。
聊天、记忆页面和原工具接口共用服务及身份判断，不建立第二套模型 Key、渠道预算、权限库或权威历史库。

```mermaid
flowchart TD
  Web[网页与 QQ 原有入口] --> Admission[已认证身份与持久消息]
  Admission --> Context[统一上下文与记忆复核]
  Domain[原聊天、研究与编辑权威存储] --> Read[只读适配与来源治理]
  Read --> Context
  Preference[已确认偏好版本] --> Context
  Context --> Provider[原 Provider Gateway 与模型账本]
  Provider --> Intent[有界工具意图]
  Intent --> Unit[独立租约的 tool 阶段]
  Unit --> Gateway[原 Tool Gateway 与 Policy]
  Gateway --> Legacy[原领域工具与持久任务入口]
  Legacy --> Domain
  Provider --> Delivery[交付前再次复核]
  Admin[记忆管理页面] --> Control[确定性管理服务]
  Control --> Preference
  Control --> Audit[版本、来源引用与控制审计]
  Audit --> Read
```

新工厂返回 `memory / context / tools / conversation / guardedInteractions / channelService / platformTools`。
`registerRoutes` 仅登记记忆页面接口；`registerCompatibilityRoutes` 可一次登记原聊天、工具、任务状态、签名渠道接口和记忆接口。二者择一，不重复注册。
`registerCatalog` 显式登记八个合同及会话 v4，不新增权限、预算、定时计划或论文工作流。
现有生产工厂保持原状，新链路须由部署装配方显式选择；本阶段没有执行这一步。

## 管理页面

- 聊天侧栏增加“记忆”入口，并能从已接受的本人消息选择偏好声明来源。
- 操作者后台增加“统一记忆管理”，展示研究、编辑来源及召回控制。
- 同一个组件提供声明、确认、更正、到期、撤回、停止召回、来源摘要及操作记录。
- 更正后重新变为待确认；模型不能确认自己的候选。
- 版本冲突保留输入草稿；账号或会话改变立即清空旧视图并丢弃延迟响应。
- 其他账号、QQ 身份和其他群的偏好不会因打开管理页而被合并或取得权限。

页面通过 `/v1/me/agent/memory/workspace` 等认证接口访问服务。`scope/interactionId/agentId` 只选择现有范围；actor、origin、管理员身份都不能由请求正文声明。
网页范围锚点必须是当前用户本人、当前 Agent 的 Web 消息。操作者范围再次核对数据库中的运营管理权限。
目前不建立 Web 与 QQ 的身份绑定，因此网页个人面板不会读取 QQ 个人偏好。

治理元数据沿用迁移 `0167` 的三张增量表。原消息、证据、编辑事件、历史版本及旧锁不迁移、不清空。
“停止召回”是逻辑控制，回执始终明确 `physicalContentDeleted=false`；既有编辑排除仍由原领域约束执行，不能借记忆接口解除旧锁。

边界：每个治理范围 200 项，操作解释最近 100 个事件；聊天来源保持四轮，研究默认 20 条、编辑 200 条。页面不是无限历史浏览器。

## 八个兼容工具入口

| 原入口 | 保留行为 |
| --- | --- |
| `search_capabilities` / `get_capability` | 沿用原目录查询与输入校验 |
| `open_capability` | 只返回 `navigation_requested`；客户端仍独立校验并执行导航 |
| `get_my_learning_data` | 只读当前已认证用户的学习数据 |
| `get_agent_work` | 沿用公开文章及当前会话本人任务查询 |
| `github_answer_question` | 保存原项目问答子任务，沿用原 provenance 与准入 |
| `github_search_projects` | 保存原搜索子任务，不在聊天阶段重跑研究 |
| `github_write_article` | 保存原写作子任务，继续检查原调用人权限 |

统一调用服务：`apps/api/src/agent-unified-tool-invocation.mjs`。
每个工具有相应 `interaction.*` 合同及匹配能力，实际执行在独立 `tool` 阶段通过原 Tool Gateway 完成，不能借 provider 阶段执行其他能力。
新会话 v4 保留原模型预算，最多四个工具子单元；子单元各计一次工具调用，父 provider 阶段不重复计费，原月度工具预算继续生效。

这些新运行合同必须有明确授权才可执行。登记目录本身不授予权限，也不改变原功能授权；缺失授权会拒绝，不自动回退到绕过网关的旧分支。隔离验收里的新增授权仅属于新建夹具账号。

子单元绑定 Agent、可信入口、父会话和 ordinal。相同请求回放持久回执，不重复提交任务；同键异文拒绝。执行前后及回放都复核领域准入，回放还核对原冻结授权的当前有效性。
未知结果、失败或丢失租约不自动重试。这不新增旧任务重试或历史 outbox 派发流程。

## 偏好自动注入与在途撤回

`agent-memory-governed-context.mjs` 在统一上下文中读取当前范围已确认、未过期、来源未撤回的偏好，保留 memoryId、修订、原声明引用及摘要。
偏好以单独的 **user 数据消息**注入，不能变成系统身份、工具授权、预算或任务指令；本次明确请求优先。
偏好按完整条目限制约 8 KB，整体仍服从原上下文与提示预算。
受控会话始终传递当前有效集合，包括空集合；固定系统规则限定历史偏好声明和旧回答格式不能恢复已撤回或已到期的偏好。偏好内容仍留在 user 数据消息，不提升为系统指令；历史原文保留，当前明确的引用分析请求仍可使用。

生成前后、工具前后、checkpoint 回放和最终返回均复核治理修订及有效偏好集合。到期无需修改旧记录，也能使在途快照失效。
受控状态查询与签名 QQ `delivery-check` 使用同一上下文服务；渠道校验兼容会话 v3 与 v4。
撤回后会阻止仍在交付路径中的旧快照，不能撤回已经发到 QQ 的消息，也不删除原历史记录。

## 本地验收与保留范围

后端复验脚本：`scripts/verify-agent-unified-architecture-local.mjs`。
前端复验脚本：`scripts/preview-agent-memory-management-local.mjs`，复用已有依赖，主应用、后台及聊天入口一起编译；浏览器夹具仅用于界面行为验收。

验收包括：原聊天/研究/编辑及 QQ 兼容回归、真实临时数据库与 HTTP 认证范围、八个工具合同和真实阶段租约、原网关预算及回执回放、四次工具上限、撤权、偏好到期/撤回及交付拦截。
模型输出使用确定性适配器，调用仍经过原 Provider Gateway 与真实隔离账本；本阶段没有新的真实模型或 QQ 登录/收发验收，不把之前 QQ 验收等同于本轮新代码的真实联合验收。

浏览器验收覆盖：待确认、确认、更正、来源追溯、撤回、停止召回、账号切换与延迟响应、窄屏、未开放接口、版本冲突和重复来源操作保护。

保留现有数据、权限、预算、计划、登录数据、历史和旧锁；不改线上、不重启线上服务、不重试旧任务。两套论文保持关闭。本轮不实现自动摘要、身份合并、跨群共享、多人娱乐或对喷功能。

本地复验示例（输出目录必须全新）：

```powershell
node scripts/verify-agent-unified-architecture-local.mjs --out-dir E:/CodexData/build/Right/agent-server-preflight/20261129/agent-unified-architecture-next
node scripts/preview-agent-memory-management-local.mjs --out-dir E:/CodexData/build/Right/agent-server-preflight/20261129/agent-memory-ui-next --dependencies-worktree E:/CODE/Right/.codex-work/agent-plugin-admin
```

未部署、未合并 main。本地代码与最终验收清单保留在该专用工作树；需要上线时还须准备独立发布、当前环境预检及新授权合同的明确启用方案。

2026-11-30 真实 QQ/模型跟进见 `xiaomoyu-unified-real-acceptance-plan-20261130.zh-CN.md` 及 `docs/releases/agent-unified-real-acceptance-20261130.json`。真实撤回测试发现数据库虽已撤回、有效集合为空，模型仍模仿历史尾标；已修复省略空集合的提示边界，176 项隔离回归及撤回、自然到期的新消息复验通过。真实工具、重复保护、21 项权限隔离和断连恢复均通过。最后补充引用先触及夹具 16 次上限，经用户批准最多追加四次，只用了两次新调用完成原生引用、真实模型和 QQ 发送回执复验；旧失败记录保留，不重试。
