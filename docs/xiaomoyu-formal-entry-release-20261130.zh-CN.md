# 小墨鱼统一记忆正式入口：本地发布准备

本轮仅准备文件，未执行线上命令。已收到 2026-12-01 的只读线上基线：0166 校验和前缀一致，九项既有授权，无 interaction.* 授权；仍需在执行前复核实际 Compose 合并与新鲜备份。不能把本地验收当作服务器更新成功。修订日期：2026-12-01。

## 更新范围

更新 API、独立交互执行器、Web、QQ worker。预期会短暂停止并重建这四个服务；QQ worker 重连期间可能短暂不能回复。QQ 网关、登录挂载、数据库、桌面、调度器和论文服务不更新、不重启。需要确认既有调度器不会消费交互执行器的全局历史通知。

权限、预算、计划、登录数据、历史和旧锁原样保留。不补发历史消息，不重试旧任务，不清理通知。迁移仅允许在已校验的 0166 基础上追加 0167 的三张统一记忆表；已应用则只检查校验和。两套论文必须已经关闭，检查发现开启即停止，不擅自修改它们。

## 三种模式

`AGENT_UNIFIED_ARCHITECTURE_MODE` 默认 `legacy`，此前未启用治理时保留旧入口。`unified` 使用治理记忆、v4 对话及八个受控工具；本次补齐生产权限兼容，不再要求新增八项 interaction.* 授权。`guarded-compat` 保留治理记忆、v3 上下文及正式偏好命令，工具走原有授权入口。已有记忆记录时，正式启动会阻止切回不读取治理的 `legacy`。

入口授权与 Agent 领域授权分开：工具入口复用真实登录用户、当前会话、群白名单、插件状态和任务发起权限；GitHub 子任务继续使用既有研究、模型、草稿、发布授权和策略，不借用入口证明执行领域操作。学习数据仍只读当前用户，QQ 不开放网页工具。论文授权记录保留，但论文服务和入口仍关闭。

入口证明只由服务器根据实时准入生成，绑定 Agent、运行、工作流摘要、请求、来源、预算及配置；进程内句柄不能由请求 JSON、模型或数据库快照伪造。运行快照和策略回执记录 `existing-domain-entry-v1`，不制造 grant ID。新进程读取已完成回执前必须重新取得准入证明。存在任何显式 interaction.* 授权历史时，继续使用原授权路径；撤销、到期、范围或风险受限不能回落绕过。冻结策略和当前策略中的拒绝/确认均限制委托入口。

API 与执行器必须使用同一模式、Agent 和原主密钥。不要重新生成密钥。旧实验变量 `AGENT_UNIFIED_ARCHITECTURE_ENABLED` 必须移除；不能同时配置。QQ worker 使用 `QQ_AGENT_CONTEXT_ENABLED=true`，配套签名 v2 入口及原生引用适配必须一并启用。QQ worker 不持有模型密钥。

## 本地证据与边界

完整回归覆盖正式认证入口、迁移约束、来源追溯、授权拒绝、预算与幂等账本、v4/兼容 v3、撤回后的注入、旧执行器拒绝新协议。具体通过数量与源码摘要在 `release-manifest.json`。

正式管理组件已在真实认证的隔离数据库观察确认、更正、撤回、停止召回、来源记录、其他账号拒绝、管理员范围隔离及 360 像素布局。QQ 协议夹具使用真实 OneBot socket、签名 HTTP、正式 API/执行器和合成账号，七条消息均交付；覆盖引用、重复去重、外人确认拒绝、旧版本拒绝及断连重连，模型调用为零。

本轮未再次进行真人 QQ/真实模型、原生 QQ 被踢、宿主机掉电、长时间稳定性及实际线上混合版本验收。此前真人收发证据属于前一轮，不充当本轮新发布的服务器证据。

## 上传与只读计划命令

上传交付目录中的 `images.tar`、`source-snapshot.tar.gz`、`release-manifest.json`、`source.patch`、`SHA256SUMS`、`scripts/` 和 `docs/` 到新目录，例如 `/www/backup/gamehub/agent-entry-20261201-r1`。原登录目录和 Compose 文件不覆盖。以下命令尚未执行。

```bash
cd /www/backup/gamehub/agent-entry-20261201-r1
sha256sum --check SHA256SUMS
docker image load --input images.tar
```

使用已有 Node 22。不要从截图猜路径：先在宝塔终端用 `command -v node` 或检查之前保留的 `/root/mooyu-qq-gateway-runtime-*/node --version`，再把绝对路径设为 `runtime`。

准备私有 `server-spec.private.json`，从当前 Docker/Compose 标签和数据库配置填写实际值。示例中的占位项必须替换，不能直接执行：

```json
{
  "agentId": "实际 Agent UUID",
  "mode": "unified",
  "roles": {
    "api": "gamehub-production-api-1",
    "executor": "gamehub-production-agent-interactions-1",
    "web": "gamehub-production-web-1",
    "qq": "mooyu-qq-worker-1"
  },
  "protected": ["mooyu-qq-napcat-1", "实际 API 数据库容器", "实际 QQ 数据库容器", "实际桌面容器", "实际调度器容器", "全部已关闭论文服务容器"],
  "databases": {
    "api": {"container": "实际 API 数据库容器", "user": "实际用户名", "database": "实际数据库名"},
    "qq": {"container": "实际 QQ 数据库容器", "user": "实际用户名", "database": "实际数据库名"}
  },
  "oldLockFiles": ["实际保留的旧锁定记录绝对路径"]
}
```

```bash
umask 077
record="/www/backup/gamehub/agent-entry-operation-20261201-r1"
"$runtime" scripts/agent-production-entry-release-plan.mjs plan "$PWD" "$PWD/server-spec.private.json" "$record"
```

`plan` 只读检查运行服务与数据库，并在全新目录生成私有快照、四个 Compose 叠加文件及审阅用 shell 文件。不会执行更新、登记合同、修改权限或扫码。若原 Compose 配置、迁移校验和、执行器命令或代码挂载不符，必须定位差异；不要跳过门禁。待处理/不确定任务不清除、不改为完成。旧终态通知仅在完整证据符合本次交互执行器策略时原样保留。

生成文件可能含 Compose 环境与运行配置，权限应为 600/目录 700；不要上传 GitHub或完整贴到聊天。发布包本身不含账号令牌、模型密钥、登录数据或线上配置。

## 后续执行步骤（本轮不执行）

先审阅四个角色的叠加文件，确认只有目标镜像和上述模式开关发生变化，原命令、网络、挂载、预算、群白名单与登录引用一致。叠加文件显式固定原运行环境值，防止基础镜像默认值改变；其中可能含密钥，必须私有保存。确认 `protected` 包含全部数据库、桌面、调度器、原网关与两套论文服务；它们的容器 ID、启动时间及指纹会逐次核对。原 Compose 文件与共享签名密钥内容的摘要必须保持一致。

```bash
bash "$record/backup.review-only.sh"
"$runtime" scripts/agent-production-entry-release-plan.mjs check "$record"
# 只有以上检查通过、备份校验成功，并已审阅更新范围后才执行：
bash "$record/upgrade.review-only.sh"
```

升级文件按 QQ worker → 执行器 → API 的顺序停止，在停止后再次检查窗口；只迁移 0167，再显式登记合同，随后按 API → 执行器 → QQ worker → Web 启动，使用 `--no-deps --pull never`。不调用旧任务重试或全局通知派发接口。

窗口检查跨多个查询和两个数据库，并非全局原子锁。调度器继续按原计划运行；需要选择没有运行中/不确定工作的窗口，不能为了通过检查清除账本或暂停原计划。停止目标服务后会再次备份和核对；发生变化则停止操作，保留现场。

全受控模式必须包含本次九项既有授权的兼容验收证明及受审镜像；旧发布包不能通过新门禁。发布前后持续比对既有授权表与配置摘要，不插入、更新或撤销任何授权。无需为发布增加八项入口授权。

## 回退

先等待新任务结束并保存同样的备份，再运行生成的 `compatibility.review-only.sh`，将 API/执行器切到同一发布镜像的 `guarded-compat`，保留正式管理、来源追溯和撤回效果。它不会删除 0167、恢复旧数据库、清理历史或改旧锁。全受控模式新增能力授权不是兼容模式的前提。若存在不确定任务，回退同样停止，不能自动重试。

不要直接恢复旧镜像并设置 `legacy`：旧镜像可能不认识已经撤回或停止召回的治理记录。需要恢复旧二进制时必须先评估兼容性并准备仍执行治理的构建。

## 更新后新任务验收

先检查 QQ 登录及群就绪，已登录则不再索取二维码；需要登录时才由用户扫码。用新消息验证普通回答、原生引用、实际工具账本、未授权账号拒绝、重复消息去重、偏好提出/明确确认/更正/撤回/到期；核对受保护服务和旧锁指纹。先进行不会踢掉账号的传输重连，再单独安排原生故障恢复验收。不能仅凭“已连接”判定收发和恢复均通过。
