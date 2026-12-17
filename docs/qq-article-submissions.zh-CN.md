# QQ 投稿

公开栏目显示「文章」，原有 `/blog` 链接继续使用。

本地开启投稿时，API 设置 BLOG_SUBMISSIONS_ENABLED=true 和 QQ_ARTICLE_SUBMISSION_SECRET。投稿密钥使用独立生成的 64 位小写十六进制字符串。对独立测试数据库运行原有 API 迁移命令，迁移会建立独立的 article_submissions schema。保留 BLOG_SUBMISSIONS_ENABLED 以继续审核已收稿件，移除 API 端投稿密钥可以关闭文件接收。

QQ worker 设置 QQ_ARTICLE_SUBMISSIONS_ENABLED=true、QQ_ARTICLE_SUBMISSION_GROUP_ID 和相同的投稿密钥。QQ_ARTICLE_SUBMISSION_API_URL 指向本地 API，填写源地址。使用 QQ_ARTICLE_SUBMISSION_USERS 可限定试投账号，多个账号用逗号分隔。空值允许指定群中的所有成员参与投稿。以上配置独立于问答白名单。

群成员先在群里 @小墨鱼 发送「投稿」。私聊白名单成员可以从联系人列表打开小墨鱼的单独聊天并发送「投稿」。收到提示后 3 分钟内上传一份不超过 5 MB 的 .docx。首版支持正文、标题和列表。后台「官方文章」中可编辑和审核投稿，审核通过后形成私有草稿，再使用文章编辑器发布。稿件署名由审核员按投稿人同意的名字填写。

群投稿只下载 NapCat 返回的腾讯 HTTPS 群文件地址，Word 留在内存中。私聊使用包含专用下载动作的 NapCat 镜像。网关核对私聊发送人、文件编号、文件名和大小后，下载到本次创建的临时目录，通过认证的 OneBot WebSocket 分块发送，清理自己的临时文件后才返回完成回执。构建本地联测镜像时，使用 `scripts/patch-napcat-private-article-download.mjs` 对固定版本做补丁，并在同目录放入 `napcat-private-article-download.mjs` 和 `qq-article-file-contract.mjs`。网关临时目录使用本次测试的临时存储。

待审稿写入成功后，投稿进程清零 Word 缓冲再给回执。失败同样清零，用户可以重新发起投稿。QQ 里的原文件继续由 QQ 管理。
