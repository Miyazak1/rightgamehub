# 正式入口集成进度

状态：本阶段本地集成、验收和发布准备完成，按操作者授权同步专用分支与草稿 PR，未执行线上发布。工作树 `agent-production-entry-20261130`，分支 `codex/agent-production-entry-20261130`，基线 `ee5ab460`。

## 已实施

- API 与独立执行器读取同一个 `AGENT_UNIFIED_ARCHITECTURE_MODE=legacy|unified|guarded-compat`；默认 legacy，开启要求原交互入口、同一 Agent 及原主密钥，论文开关继续拒绝启用。旧实验布尔变量被拒绝，避免配置歧义。
- 正式 bootstrap CLI 显式登记 v4 及八个工具合同，不改变权限、预算、计划。API 注册统一管理页接口、受控工具与新消息接口；未配置 QQ 时只开放已认证 Web v2，不注册无密钥的 QQ 接口。
- API 为新 Web/QQ 消息写入服务端 `requiredConversationVersion=4`；旧执行器拒绝，不允许静默降级。元数据不是客户端可声明字段。
- QQ 运行工厂使用 `QQ_AGENT_CONTEXT_ENABLED=true|false`，默认 false；开启时同时构造原生引用适配及签名 v2 客户端，缺少配套仓库会拒绝启动。
- 正式 `记忆 设置：原文`、`记忆 确认 编号/版本`、`记忆 更正 编号/版本：原文`、`记忆 撤回 编号/版本`、`记忆 停止召回 编号/版本`、`记忆 列表/帮助` 直接调用统一记忆服务。确认必须来自本人另一条明确消息，不由模型确认，不计模型调用。来源仍是当前已接受的本人原文，编号只在当前范围查找，版本 CAS 继续生效。
- 控制回复交付时只读核对持久审计回执、原始命令、本人来源及当前修订；伪造回执或状态改变会拒绝。没有为了绕过交付检查制造模型 run。

## 当前证据

- 最终全回归 r9：187 项通过、0 失败、0 跳过，388 份冻结源码检查；含真实 0166 → 0167 迁移和重复执行，已有数据行保持不变。证据 `E:/CodexData/build/Right/agent-server-preflight/20261130/agent-production-entry-r9/acceptance.json`。
- 测试实际使用正式 `createRuntime`、真实认证 token、管理接口和正式执行器工厂，确认页面接口与 v4 的偏好快照、提供商账本、无自动新增授权，并验证旧执行器拒绝新消息。
- 全新正式页面环境：`E:/CodexData/build/Right/agent-server-preflight/20261130/agent-formal-entry-ui-r1`。独立 PostgreSQL、正式 API 工厂及实际执行器 CLI，合成账号；不使用真实模型。
- UI CUA 已观察：待确认 r1 → 确认 r2 → 更正并重新待确认 r3 → 确认 r4 → 撤回 r5 → 停止召回 r6；来源与真实审计关联原声明，另一个真实认证测试账号被拒绝，操作者只能查看领域范围；360 宽度卡片正常。
- UI 的非原文“我希望回答详细”被禁止保存；改为声明中确有的“希望回答详细”才可保存。没有篡改原文来通过测试。
- 原 QQ 真机环境 `qq-unified-real-lab-r2` 未停止、未重启，原网关/登录挂载和全部旧数据保留。

## 已补齐的验收

- 页面审计 `agent-formal-entry-ui-r1/ui-database-acceptance.json`：一条物理消息、两版偏好、六个控制事件和两个来源关联仍在；偏好停止召回 r6，模型/工具调用均为零。
- 冷启动新配置环境 `agent-formal-entry-ui-r2/formal-qq-acceptance.json`：七条合成 QQ 消息全交付；引用正确、重复没有第二次回复、其他人确认和旧版本确认被拒绝、socket 重连成功。使用真实 OneBot socket、签名 API、正式工厂及执行器，不是新一轮真人登录证据。
- 兼容 v3 保持治理：已确认偏好继续注入，撤回后停止注入；旧终态通知逐行保持不变，不派发历史 outbox；已有治理记录时 legacy 启动被拒绝。新消息交给旧执行器会失败而不是静默降级。
- 发布工具仅生成私有记录与审阅用命令，四个目标角色之外的服务不进入更新命令；检查旧锁、权限、预算配置、群策略、计划和受保护服务指纹。终态通知使用本次交互执行器专用策略，不复用网关更新豁免。

## 发布准备与未覆盖范围

发布文件、镜像、最终验收路径和宝塔步骤以 `xiaomoyu-formal-entry-release-20261130.zh-CN.md` 及交付 manifest 为准。线上清单尚未读取，不能声称当前服务器可直接切换。没有修改线上、没有重试旧任务、没有停止原真实 QQ 现场；两套论文保持关闭。

交付包：`E:/CodexData/build/Right/agent-server-preflight/20261130/agent-unified-entry-20261130-r3.tar.gz`。工作目录 `agent-entry-release-r7` 中包含三套镜像、源码快照、更新/回退步骤和证据。最终 API/执行器/QQ worker 在全新 `agent-formal-entry-image-r1` 环境直接使用交付镜像、没有业务源码挂载，七条协议消息再次通过。镜像内 102 份源文件逐个核对一致，516 份历史 Web 静态资源保持一致。

未新增真人 QQ/真实模型、原生被踢、宿主机故障和长时间稳定性证据。代码通过专用分支与草稿 PR 审查，未合并 main；线上状态须取得新的只读报告后另行判断，不能沿用旧截图当作当前状态。
