# 统一记忆与共享会话：本地发布文件

本轮只制作与验收文件，不执行线上更新。包含此前统一记忆、权限兼容、多人共享会话及可追溯摘录。源码真人验收与本次镜像/迁移验收分别列入 proofs，不能把本地结果当作线上更新成功。

## 更新和重启范围

只更新 API、独立交互执行器、Web、QQ worker。执行升级时停止 QQ worker、执行器、API，随后依次启动 API、执行器、QQ worker、Web；仅指定这四个 Compose service，使用 `--no-deps --pull never`。QQ worker 重连期间暂不能回复。

QQ 原生网关及登录挂载、数据库容器、桌面、原调度器、论文服务不更新、不重启。授权、预算、计划、历史、原主密钥、共享签名密钥及旧锁保留；不补发旧消息、不重试旧任务、不清通知。两套论文必须已关闭，发现开启时停止检查，不擅自改变现场。

迁移必须精确匹配已审阅的 0166、0167 或 0168 前缀。只在一个事务中补齐缺失的 0167/0168；已有前缀逐个校验，缺失旧版本、校验和变化或未来版本均拒绝。重复执行不重复迁移。不会删除或恢复旧数据库。168 迁移只添加五张共享元数据/摘要表；167 添加三张治理记忆表。

## 模式与回退

目标 API 与执行器共同设置 `AGENT_UNIFIED_ARCHITECTURE_MODE=unified`、`AGENT_SHARED_SESSIONS_ENABLED=true`、`AGENT_CONVERSATION_SUMMARY_ENABLED=true`；QQ worker 保持 `QQ_AGENT_CONTEXT_ENABLED=true`。八个受控工具复用原入口和领域权限，不新增授权。原生引用仍遵循本人范围，不能借共享话题读另一成员私人历史。

兼容回退使用同一受审镜像的 `guarded-compat`，关闭共享/摘要开关，保留治理记忆和原工具权限。旧共享记录保留，但该模式不再提供共享话题或其历史引用。回退仍检查在途任务、授权、预算、计划及旧锁，不自动重试。不能删除 0167/0168、恢复旧数据库，或退回不执行治理的旧二进制/legacy。

## 上传后先检查，不执行升级

上传新归档及其 `.sha256` 文件到一个全新目录。不要覆盖旧包、Compose、原私有配置或登录目录。下面以 `agent-shared-entry-20261201-r1.tar.gz` 为归档名，目录可按本次交付实际名称调整：

```bash
umask 077
cd /www/backup/gamehub
sha256sum --check agent-shared-entry-20261201-r1.tar.gz.sha256
mkdir agent-shared-entry-20261201-r1
tar -xzf agent-shared-entry-20261201-r1.tar.gz -C agent-shared-entry-20261201-r1
cd agent-shared-entry-20261201-r1
sha256sum --check SHA256SUMS
docker image load --input images.tar
```

使用已有 Node 22；先用 `command -v node` 或检查之前保留的私有 Node 绝对路径，确认版本后设置 `runtime`。不要从截图猜路径，不下载或替换系统 Node。

本地文件不能推断最新生产 Compose。私有 `server-spec.private.json` 需由服务器当前 Docker 标签、环境引用与旧锁清单生成/核对。它不含数据库密码字段，但不得提交 GitHub；后续生成的叠加配置可能含原环境中的密钥，权限必须为 600。下面只是字段说明，不可把示例占位值直接用于操作：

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
  "protected": ["原 QQ 网关", "全部数据库", "桌面", "原调度器", "全部已关闭论文服务"],
  "databases": {
    "api": {"container": "实际 API 数据库容器", "user": "实际用户", "database": "实际库名"},
    "qq": {"container": "实际 QQ 数据库容器", "user": "实际用户", "database": "实际库名"}
  },
  "oldLockFiles": ["每份旧锁定记录的绝对路径"]
}
```

```bash
record=/www/backup/gamehub/agent-shared-operation-20261201-r1
"$runtime" scripts/agent-shared-entry-release-plan.mjs plan "$PWD" "$PWD/server-spec.private.json" "$record"
```

`plan` 只读生产容器与数据库，在全新私有目录生成目标/兼容叠加配置、原配置快照和审阅脚本。不会执行 stop/up/迁移/合同登记/扫码。校验原 Compose 与运行环境、原主密钥及签名密钥引用、镜像/挂载、全部保护容器、论文关闭、迁移前缀、授权、预算、计划、旧锁及发布窗口。原代码挂载遮蔽、配置漂移或不确定任务会阻挡；不要绕过门禁或清账本。

## 以后执行更新时使用的步骤（本轮不执行）

先审阅四个角色全部叠加配置和 `upgrade.review-only.sh`、`compatibility.review-only.sh`，确认范围、镜像、命令、原环境/挂载不变。记录中的保护范围必须包含全部数据库、桌面、原网关、调度器及关闭的论文服务。然后才可使用：

```bash
bash "$record/backup.review-only.sh"
"$runtime" scripts/agent-shared-entry-release-plan.mjs check "$record"
# 以上通过且更新范围已审阅后，未来才执行：
bash "$record/upgrade.review-only.sh"
```

升级脚本在停止三个目标角色后再次核对窗口并制作新备份，再精确迁移、登记合同和启动四个目标角色。检查不是跨库全局原子锁，不能用历史截图代替执行前窗口。备份需在半小时内生成并校验；变化时保留现场停止，不自动回滚或重跑旧任务。

需要兼容回退时，同样先等待任务结束、备份并审阅：

```bash
bash "$record/compatibility.review-only.sh"
```

## 更新后的新任务验收及未覆盖范围

先核对保护容器、旧锁、授权/预算/计划和登录挂载，再验证新 QQ 消息、本人原生引用、去重、未授权账号拒绝、偏好完整生命周期、共享创建/加入/来源摘要/退出/私人隔离及工具账本。已登录不主动重新扫码。传输重连验收与腾讯原生被踢、网关/宿主故障恢复分开记录。

源码已有两位真人 QQ 与真实模型验收，238 项隔离回归；本次包另核对实际镜像内源文件、精确迁移、冷启动、静态资源与合成 QQ 协议，不挤占真人 QQ 会话。跨成员原生引用新适配、长时间压力、腾讯原生被踢与宿主故障恢复、实际生产 Compose 合并和新鲜生产窗口尚未覆盖。


## 本次封存结果

本地归档为 `agent-shared-entry-20261201-r1.tar.gz`，589934756 字节，SHA-256 为 `249aad2ede7db79333e27fd1eef2964957fa4728bad0d88975ff783dc1ca39eb`。归档二十个成员已逐个流式比对，没有重复解压大型镜像。发布目录中的同名说明按封存时点保留；本文新增的封存结果不改写已验证的旧归档。

本次镜像内 116 份源文件核对一致，516 份原 Web 静态资源保留。新增三项发布纯测试通过；三个一次性数据库验证 166/167→168、168 幂等及失败完整回滚，595 次旧表摘要比对一致。开启共享功能的正式认证 API 完成创建/同 requestId 回放/邀请加入/更名/退出/关闭，跨用户锚点读取返回 404。七条合成 QQ 消息交付，引用/去重/传输重连通过，未调用真实模型或触碰原生 QQ。管理页交互沿用源码一致的已通过证据，未冒充新的全主应用浏览器验收。

原本地真人 API、worker、数据库及原生网关的容器身份、镜像、启动时间和重启次数均保持。完整 238 项业务回归源码摘要未变。交付证据见 `releases/agent-shared-release-acceptance-20261201.json`；最新生产私有 spec、Compose 合并及发布窗口尚未核对，本轮未操作线上。
