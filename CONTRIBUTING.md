# 参与贡献

感谢你愿意改进引文工坊。这是一个小工具，贡献流程也尽量简单。

## 先确认问题

- 提 Issue 前先搜一下，避免重复
- Bug 请附：操作系统、Node 版本、用的哪个数据源、复现步骤、控制台报错
- 界面问题请附截图，写明浏览器版本

## 本地开发

```bash
git clone https://github.com/YouliGit/paper-cite-studio.git
cd paper-cite-studio
npm install
npm run dev
```

提交前必须跑通：

```bash
npm test        # 格式化 + 期号解析，两个纯函数测试
npm run build   # 生产构建
```

## 代码约定

- 只写中文注释，变量名和函数名用英文
- `src/lib/` 下的模块保持纯逻辑，不引入 React 依赖
- 新增数据源：在 `src/lib/` 写适配器，导出 `search({ keyword, page, filters, order })`，
  返回 `{ items, total, page, pageSize, totalPages }`；在 `sources.js` 注册；
  跨域请求在 `vite.config.js` 加代理
- 不要改 `format.js` 和 `word.js` 里的排版参数而不说明理由，这些值是从真实论文样本
  逐字段量出来的，改动会让导出结果跑偏

## 不要做的事

- 不要提交 `.cnki-cookie.json`（已在 `.gitignore`）
- 不要为了提高速度并发请求知网，会触发 IP 级风控
- 不要加入登录凭证、账号密码、机构身份相关逻辑

## 提交信息

用中文，至少说明三件事：

1. 改了什么文件
2. 具体改了什么
3. 解决了什么问题、怎么验证的

示例：

```
fix: 修正知网期号解析在合期时的误判

src/lib/cnki.js：issueOfFilename 在文件名长度不足时直接返回空。
原因是 6 位与 7 位格式混用，截取会错位。
验证：node test-cnki.mjs 12 个用例通过，含 Z1 合期边界。
```

## 许可证

提交代码即表示同意以 [MIT](LICENSE) 协议发布你的贡献。
