# 引文工坊 · Paper Cite Studio

[![CI](https://github.com/YouliGit/paper-cite-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/YouliGit/paper-cite-studio/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/Node-%E2%89%A520-brightgreen.svg)](https://nodejs.org/)

一个跑在本地的**参考文献工作台**。

输入关键词 → 勾选文献 → 自动排成 GB/T 7714-2015 格式 → 导出排版好的 Word。

不注册、不上传、数据只在你机器上流转。

> 直接下载源码包：[`paper-cite-studio.zip`](paper-cite-studio.zip) ｜ 校验清单：[`SHA256SUMS.txt`](SHA256SUMS.txt)

**文档导航**

| 文档 | 内容 |
|---|---|
| [README](README.md) | 安装、使用、配置、已知限制 |
| [CHANGELOG](CHANGELOG.md) | 版本变更记录 |
| [CONTRIBUTING](CONTRIBUTING.md) | 开发约定、提交规范 |
| [SECURITY](SECURITY.md) | 数据处理与凭证说明 |
| [LICENSE](LICENSE) | MIT |

---

## 它解决什么问题

写论文最后要附参考文献，格式有国标要求：作者列几个、`[J]` 还是 `[M]`、期刊要不要写卷期页、英文作者用 `et al` 还是 `等`。手打几十条很容易错，改起来更烦。

这个工具把这段流程自动化：

```
检索四个来源 → 勾选想要的 → 落成国标格式 → 一键复制 / 导出 Word
```

**它的定位是「引用排版工具」，不是文献阅读器。** 想细看某篇论文，点标题直接跳到来源网站。

---

## 功能

| 功能 | 状态 | 说明 |
|---|---|---|
| 中国知网检索 | 可用，需配置 | 直连知网主站全库，结果与官网一致 |
| OpenAlex 检索 | 可用 | 2.6 亿篇全球文献，国内直连 |
| Crossref 检索 | 可用 | 1.5 亿+ DOI，国内直连 |
| 谷歌学术检索 | 代码完整 | 中国大陆网络不可达 |
| GB/T 7714-2015 排版 | 可用 | 期刊 / 专著 / 学位论文 / 会议 / 报纸 / 电子资源 |
| 一键复制纯文本 | 可用 | 粘进论文直接用 |
| 导出 Word | 可用 | 真实 .docx，自动编号，排版对齐样本 |
| 跨页勾选 | 可用 | 翻页后已选条目保留 |
| 页缓存 | 可用 | 翻回已看过的页零延迟 |
| 粘贴导入 | 可用 | 知网导出文本 → 自动拆成表格 |
| 手机端 | 不支持 | 桌面优先，未做竖屏适配 |

---

## 快速开始

### 环境要求

- Node.js **20 或更高**
- npm（随 Node 安装）

### 安装与运行

```bash
git clone https://github.com/YouliGit/paper-cite-studio.git
cd paper-cite-studio
npm install
npm run dev
```

打开 <http://localhost:5273/>。

Windows 用户也可以直接双击仓库里的 `启动.bat`，它会自动安装依赖并打开浏览器。

---

## 使用流程

### 1. 检索

左侧输入关键词，选择数据源。

不同来源能筛的条件不同：

| 来源 | 文献类型 | 年份 | 作者 | 刊名 |
|---|---|---|---|---|
| 中国知网 | ✅ | ❌ | ❌ | ❌ |
| OpenAlex | ✅ | ✅ | ✅ | ✅ |
| Crossref | ✅ | ✅ | ✅ | ✅ |
| 谷歌学术 | ✅ | ❌ | ❌ | ❌ |

知网那三个不支持，是接口限制：知网检索接口只接受一个检索条件，叠加第二个会直接返回空结果。界面上会隐藏这几个输入框。

### 2. 勾选

点每行左边的小方框。**跨页保留**，切排序或翻页都不会丢。

想看某篇的详情，点标题，会在新标签打开来源网站。

### 3. 生成与导出

右侧实时显示排版预览。两种出口：

- **复制**：纯文本，带悬挂缩进，粘进 Word 后自己调格式
- **导出 Word**：生成 `.docx`，标题黑体三号居中，正文宋体五号，1.67 倍行距，`[1][2][3]` 是 Word 真实自动编号（增删条目会自动重排）

---

## 知网配置（首次必做）

知网主站要求一份完整的浏览器会话 cookie。缺了它，请求会返回 403。

**只需做一次**，之后会存进项目根目录的 `.cnki-cookie.json`，重启自动恢复。

1. 浏览器打开 <https://kns.cnki.net/kns8s/>
2. 按 `F12`，在 Console 执行：

   ```js
   document.cookie
   ```

   复制输出的整串。
3. 打开本工具 <http://localhost:5273/>，在 Console 执行（把上面那串粘进去）：

   ```js
   fetch('/__cnki-cookie', { method: 'POST', body: '粘贴到这里' })
     .then(r => r.json()).then(console.log)
   ```

4. 看到 `{"added":[...],"total":...}` 即成功。

> **工具不会保存你的账号。** 代码里有登录 cookie 黑名单，`LID`、`Ecp_LoginStuts`、`c_m_LinID` 这类身份凭证会被直接丢弃，只保留匿名会话需要的键。

### 知网的使用节奏

知网有反爬机制。实测 1 分钟内约 4 次请求就会触发人机验证，而且**一旦触发，整个 IP 都会进入验证状态**，连浏览器一起受影响。

工具已经做了这些防护：

- 请求串行排队，间隔 12 秒
- 一页取 50 条（一次请求拿够候选，减少翻页）
- 关闭后台预取

遇到验证码时：打开 <https://kns.cnki.net/kns8s/> 手动过一次滑块，再回来重试。

**批量检索请用 OpenAlex 或 Crossref。知网留给「精确定位少量文献」。**

---

## Word 导出格式

参数是从一份真实论文的 `参考文献.docx` 里逐项量出来的：

| 项目 | 取值 |
|---|---|
| 纸张 | A4 210×297mm |
| 页边距 | 上下 25.4mm，左右 31.8mm |
| 正文字体 | 中文 宋体 / 西文 Times New Roman |
| 正文字号 | 五号（10.5pt），`w:sz=21` |
| 行距 | 多倍行距 1.67，`w:line=401 auto` |
| 编号 | Word 自动编号 `[%1]` |
| 缩进 | 左缩进 22pt + 悬挂 22pt，`w:ind left=440 hanging=440` |
| 标题 | 黑体 三号 加粗 居中（可关闭） |

右侧「排版设置」里的每一项都能改，预览和导出同步变化。

---

## 国标细节

- 作者 3 个以内全列，超过 3 个列前 3 + `等`；纯拉丁字母作者用 `et al`
- 文献类型：`[J]` 期刊 `[M]` 专著 `[D]` 学位论文 `[C]` 会议 `[N]` 报纸 `[EB/OL]` 电子资源
- 期刊：`刊名, 年, 卷(期): 起页-止页`
- 会议：`[C]//会议录名. 出版地: 出版者, 年: 页码`，出版项缺失时不留空壳
- 报纸：`报纸名, 出版日期`，不会年份重复
- 学位论文：`保存地: 授予单位, 年`
- 电子资源：`(更新日期)[引用日期]. 链接`，引用日期缺失时不输出空的 `[]`
- 自动清理知网的 `~#@关键词@#~` 高亮标记

---

## 项目结构

```
src/
├── App.jsx              主界面：搜索、筛选、缓存、表格、预览、导出
├── styles.css           全部样式
├── data/
│   └── sample.js        演示数据
└── lib/
    ├── sources.js       数据源注册表（统一检索入口）
    ├── throttle.js      串行节流队列（所有源共用）
    ├── cnki.js          知网主站适配器
    ├── openalex.js      OpenAlex 适配器
    ├── crossref.js      Crossref 适配器
    ├── gscholar.js      谷歌学术适配器
    ├── format.js        GB/T 7714-2015 格式化引擎（纯函数）
    ├── parse.js         知网导出文本解析器（纯函数）
    └── word.js          docx 生成
```

`lib/` 与 UI 完全解耦：纯函数不依赖 React，可以直接搬去做命令行工具或 MCP 服务。

### 加一个数据源

1. 写 `lib/xxx.js`，导出 `search({ keyword, page, filters, order })`，返回 `{ items, total, page, pageSize, totalPages }`
2. 在 `lib/sources.js` 的 `SOURCES` 里注册
3. 在 `vite.config.js` 加一条代理（如果跨域）

`items` 每条需要：`title` / `authors`（数组）/ `type` / `journal` / `year` / `issue` / `pages` / `url` / `source`。

---

## 开发

```bash
npm run dev        # 开发服务器，热更新
npm run build      # 生产构建到 dist/
npm run preview    # 预览生产构建
```

### 测试

两个纯函数测试，不联网，CI 每次推送都会跑：

```bash
npm test               # 一次跑完下面两个
node test-format.mjs   # GB/T 7714 格式化，含边界用例
node test-cnki.mjs     # 知网期号解析
```

### 技术栈

Vite 6 · React 18 · 手写 CSS · docx 9

没有 UI 框架，没有状态管理库，运行时依赖只有 3 个。

---

## 已知限制

1. **知网不提供页码、卷号、摘要**。列表只有年+期（期号从文件名解析，解析不出就留空），起止页要进原文页看。
2. **知网的年份 / 作者 / 刊名筛选做不了**。接口只认一个检索条件。
3. **知网需要手动导入一次 cookie**，且低频使用。
4. **谷歌学术国内不可达**。国内镜像实测全部失效，英文文献请用 OpenAlex。
5. **英文作者没做姓氏大写转换**。GB/T 7714 严格格式是 `CORSO G`，目前保留原名。国内多数学校接受原名。
6. **OpenAlex 偶有作者字段合并**。上游数据会把两位作者粘成一个名字（如 `Rui Zhou Zhenzhen Liu`），属于数据源问题，导出后请核对作者列表。
7. **打包成 .exe 后 Vite 代理失效**。Tauri 版本需要用 Rust 端发请求。

---

## 路线图

- [x] 四个数据源接入
- [x] GB/T 7714-2015 格式化引擎
- [x] Word 导出，逐字段对齐样本
- [x] 页缓存与跨页勾选
- [ ] Tauri 2 打包成 .exe（Rust 端接管 HTTP）
- [ ] 多套排版模板（不同学校要求）
- [ ] 本地历史与收藏（SQLite）
- [ ] MCP Server，供 AI 工具调用

---

## 免责声明

本项目仅用于**个人学术写作中的引用格式整理**。

- 数据来自各平台公开检索页面与公开 API，版权归原平台所有
- 请遵守各平台的服务条款，不要高频抓取
- 工具不存储、不分发论文全文
- 导出的参考文献请自行核对准确性

---

## 许可证

[MIT](LICENSE)
