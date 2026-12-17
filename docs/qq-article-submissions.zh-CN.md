# QQ 群友投稿

公开栏目显示「文章」，原有 `/blog` 链接继续使用。

本地开启投稿时，API 设置 BLOG_SUBMISSIONS_ENABLED=true 和 QQ_ARTICLE_SUBMISSION_SECRET。投稿密钥使用独立生成的 64 位小写十六进制字符串。对独立测试数据库运行原有 API 迁移命令，迁移会建立独立的 article_submissions schema。保留 BLOG_SUBMISSIONS_ENABLED 以继续审核已收稿件，移除 API 端投稿密钥可以关闭文件接收。

QQ worker 设置 QQ_ARTICLE_SUBMISSIONS_ENABLED=true、QQ_ARTICLE_SUBMISSION_GROUP_ID 和相同的投稿密钥。QQ_ARTICLE_SUBMISSION_API_URL 指向本地 API，填写源地址。使用 QQ_ARTICLE_SUBMISSION_USERS 可限定试投账号，多个账号用逗号分隔。空值允许指定群中的所有成员参与投稿。以上配置独立于问答白名单。

成员先 @小墨鱼 投稿，收到提示后 3 分钟内上传一份不超过 5 MB 的 .docx。首版支持正文、标题和列表。后台「官方文章」中可编辑和审核投稿，审核通过后形成私有草稿，再使用文章编辑器发布。稿件署名由审核员按投稿人同意的名字填写。

下载只使用内存，接受 NapCat 返回的腾讯 HTTPS 群文件地址。稿件写入成功后清零 Word 缓冲再给回执。失败时也清零，用户可以重新发起投稿。QQ 群文件继续由 QQ 管理。文件格式和下载接口异常时，收件不会进入普通问答或 GitHub 调研流程。
