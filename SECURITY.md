# 安全说明

## 数据安全

本工具完全在本地运行，**不收集、不上传任何数据**：

- 检索关键词只发往用户选择的数据源
- 勾选的文献只存在浏览器内存里，刷新即清空
- 导出的 `.docx` 直接写入本机下载目录
- 项目不含任何统计、埋点、远程日志

## 凭证安全

- 工具不要求注册或登录
- 知网在校园网 / 机构 IP 下会自动登录，浏览器 `document.cookie` 里会出现
  `LID`、`Ecp_LoginStuts`、`c_m_LinID` 等身份凭证
- `vite.config.js` 中有 `LOGIN_COOKIE_KEYS` 黑名单，这些键在灌入会话时会被丢弃，
  从 `.cnki-cookie.json` 恢复时也会丢弃并清洗文件
- `.cnki-cookie.json` 已在 `.gitignore`，不会被提交

如果你发现黑名单之外还有身份类 cookie 被保留，请提 Issue 或按下方方式联系。

## 报告漏洞

本工具是本地桌面工具，攻击面很小，但仍欢迎报告：

1. 不要在公开 Issue 里贴真实 cookie 或 token
2. 通过 GitHub Security Advisory 私密报告：
   <https://github.com/YouliGit/paper-cite-studio/security/advisories/new>
3. 或在 Issue 中描述现象，并说明「细节需私下提供」

会尽快回应，确认的问题会尽快修复并在 CHANGELOG 中记录。
