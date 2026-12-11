/* ==========================================================
 * 知网检索适配器 —— 主站 kns.cnki.net
 *
 * 为什么是主站而不是 search.cnki.com.cn：
 *   search.cnki.com.cn 是「知网空间」，即知网的免费公开阅读站，
 *   收录只是主站的一个子集（大量期刊、学位论文、会议不在里面），
 *   而且它的检索接口按 IP 限流极严，正常翻页都可能被判 403。
 *   用户对比的「知网检索」其实是主站 kns.cnki.net，两边结果
 *   天生不同 —— 这不是本工具写错了，是数据源本来就不同。
 *   所以这里改成直接打主站的检索接口。
 *
 * 接口：
 *   POST https://kns.cnki.net/kns8s/brief/grid
 *   表单参数，返回的是一段 HTML 片段（不是 JSON），
 *   结果表格 class="result-table-list"，每页 10/20/50 条。
 *
 * 能力边界（都是实测结论，别凭直觉改）：
 *   ✓ 关键词检索（主题字段 SU）
 *   ✓ 按文献类型切库（Classid + KuaKuCode 必须一起换）
 *   ✓ 排序：相关度 FFD / 发表时间 PT / 被引 CF / 下载 DFR / 综合 ZH
 *   ✓ 翻页 pageNum
 *   ✗ 二次筛选（年份、作者、刊名叠加）—— 接口只认单个检索条件，
 *     多塞一个 Item 就直接返回空结果。已在界面上标注。
 *
 * 开发环境通过 Vite 代理 /api/knsi 转发，并复用一份会话 cookie。
 * ========================================================== */

import { createQueue } from './throttle.js'

const ENDPOINT = '/api/knsi/kns8s/brief/grid'

/**
 * 各文献库的 classid，取自检索页「已选条件」的 data-id。
 * 总库是 WD0FTY92，其余十个库按知网前端的顺序排列。
 */
const CLASSID = {
  all: 'WD0FTY92',
  journal: 'YSTT4HG0',
  thesis: 'LSTPFY1C',
  book: 'EMRPGLPA',
  conference: 'JUP3MUPD',
  newspaper: 'MPMFIG1A',
  standard: 'WQ0UVIAA',
  achievement: 'BLZOG7CK',
  collection: 'PWFIRAGL',
  feature: 'NN3FJMUV',
  video: 'NLBO1Z6R',
}

/** 跨库检索要带上的全部库代码，顺序沿用知网前端 */
const KUAKU_ALL = [
  'YSTT4HG0', 'LSTPFY1C', 'EMRPGLPA', 'JUP3MUPD', 'MPMFIG1A',
  'WQ0UVIAA', 'BLZOG7CK', 'PWFIRAGL', 'NN3FJMUV', 'NLBO1Z6R',
].join(',')

/** 界面上的类型选项 -> classid 键 */
export const TYPE_OPTIONS = [
  { value: '', label: '全部' },
  { value: 'journal', label: '学术期刊' },
  { value: 'thesis', label: '学位论文' },
  { value: 'conference', label: '会议' },
  { value: 'newspaper', label: '报纸' },
]

/**
 * 排序方式 -> 接口 sortField
 *
 * 取值来自结果页排序控件的 data-sort 属性：
 *   <li data-sort="FFD">相关度   <li data-sort="PT">发表时间
 *   <li data-sort="CF">被引      <li data-sort="DFR">下载
 *   <li data-sort="ZH">综合
 * 其中 FFD 与 ZH 只支持倒序。
 */
export const ORDER_OPTIONS = [
  { value: 'FFD', label: '相关度' },
  { value: 'PT', label: '发表时间' },
  { value: 'CF', label: '被引次数' },
  { value: 'DFR', label: '下载次数' },
  { value: 'ZH', label: '综合' },
]

/** 结果表 td.data 里的类型文字 -> GB/T 7714 类型标识 */
const TYPE_BY_LABEL = {
  期刊: 'J',
  外文期刊: 'J',
  学术辑刊: 'J',
  特色期刊: 'J',
  博士: 'D',
  硕士: 'D',
  学位论文: 'D',
  国内会议: 'C',
  国际会议: 'C',
  会议: 'C',
  报纸: 'N',
  年鉴: 'G',
  图书: 'M',
  标准: 'S',
  专利: 'P',
  成果: 'R',
  视频: 'Z',
}

/** 切库检索时 td.data 为空，用 classid 反推类型 */
const TYPE_BY_CLASSID = {
  journal: 'J',
  thesis: 'D',
  conference: 'C',
  newspaper: 'N',
  book: 'M',
  standard: 'S',
  achievement: 'R',
  collection: 'J',
  feature: 'J',
}

/** 类型标识 -> 展示名 */
const TYPE_LABEL = {
  J: '期刊',
  D: '学位论文',
  C: '会议',
  N: '报纸',
  M: '图书',
  S: '标准',
  P: '专利',
  R: '成果',
  G: '年鉴',
  Z: '其他',
}

/** 把「1,234」这类计数转成数字 */
function toNum(s) {
  const n = Number(String(s || '').replace(/[^\d]/g, ''))
  return Number.isFinite(n) ? n : 0
}

/**
 * 从知网文件名里解析期号。
 *   期刊文件名形如 ANHE202623029 = 刊号 + 年 + 期(2) + 序号(3)
 *   也可能是 2 位期号 + 4 位序号，或 Z1 这种合期
 * 解析不出来就返回空 —— 宁可缺，也不要写错。
 */
export function issueOfFilename(filename, year) {
  if (!filename || !year) return ''
  const i = filename.indexOf(year)
  if (i < 0) return ''
  const tail = filename.slice(i + year.length)
  // 只认「2 位期号 + 3~4 位序号」或「Z1 合期 + 3~4 位序号」
  const m = tail.match(/^(\d{2}|Z\d)(\d{3,4})$/)
  if (!m) return ''
  const issue = m[1]
  if (/^\d+$/.test(issue)) {
    const n = Number(issue)
    if (n < 1 || n > 60) return ''
  }
  return issue
}

/** 作者单元格：优先取每个作者的 a 标签，没有链接就按分隔符拆 */
function readAuthors(td) {
  if (!td) return []
  const links = [...td.querySelectorAll('a')]
  if (links.length) {
    return links.map((a) => a.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean)
  }
  return td.textContent
    .split(/[;；,，]/)
    .map((x) => x.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

/** 一行的原始 HTML -> 本项目统一结构 */
function normalizeRow(tr, index, typeKey) {
  const nameTd = tr.querySelector('td.name')
  const link = nameTd?.querySelector('a.fz14') || nameTd?.querySelector('a')

  let title = (link?.textContent || nameTd?.textContent || '').replace(/\s+/g, ' ').trim()
  // 去掉「免费」「HTML阅读」这类角标文字
  title = title.replace(/(免费|网络首发|增强出版|优先出版)+$/g, '').trim() || '（无题名）'

  const href = link?.getAttribute('href') || ''
  const opLink = tr.querySelector('td.operat a[data-filename]')
  const filename = opLink?.dataset.filename || ''
  const dbname = opLink?.dataset.dbname || ''
  const resource = opLink?.dataset.resource || ''

  const dateText = (tr.querySelector('td.date')?.innerText || '').replace(/\s+/g, ' ').trim()
  const year = (dateText.match(/\d{4}/) || [''])[0]

  const labelText = (tr.querySelector('td.data')?.innerText || '').replace(/\s+/g, '').trim()
  let type = TYPE_BY_LABEL[labelText] || ''
  if (!type) type = TYPE_BY_CLASSID[typeKey] || 'J'
  // 只有期刊的「期」才有意义，学位论文、报纸都是日期
  if (resource === 'DISSERTATION' || /\.(nh|cd)$/i.test(filename)) type = 'D'

  const journal = (
    tr.querySelector('td.source a')?.textContent ||
    tr.querySelector('td.source')?.innerText ||
    ''
  ).replace(/\s+/g, ' ').trim()

  const issue = type === 'J' ? issueOfFilename(filename, year) : ''
  const isPaper = type === 'N'

  return {
    id: filename || `${href.slice(-24)}_${index}`,
    title,
    authors: readAuthors(tr.querySelector('td.author')),
    type,
    dbLabel: labelText || TYPE_LABEL[type] || '文献',
    journal,
    year,
    issue,
    issueText: isPaper ? dateText : issue ? `${issue}期` : '',
    date: dateText,
    pages: '',
    summary: '',
    keywords: [],
    citations: toNum(tr.querySelector('td.quote')?.innerText),
    downloads: toNum(tr.querySelector('td.download')?.innerText),
    // 列表自带的链接就是知网自己的知网节地址，最可靠
    url: href || (filename ? `https://kns.cnki.net/kcms2/article/abstract?dbname=${encodeURIComponent(dbname)}&filename=${encodeURIComponent(filename)}` : ''),
    source: 'cnki',
    raw: { filename, dbname, resource },
  }
}

/** HTML 片段 -> { items, total, totalPages } */
function parseGridHtml(html, typeKey) {
  if (!html || !/result-table-list/.test(html)) {
    if (/验证码|安全验证|滑动验证/.test(html)) {
      throw new Error('知网要求人机验证了。请打开 kns.cnki.net 手动搜一次，再回来重试。')
    }
    throw new Error('知网返回的页面里没有检索结果表，接口可能变了')
  }

  const doc = new DOMParser().parseFromString(html, 'text/html')
  const rows = [...doc.querySelectorAll('table.result-table-list tbody tr')]

  // 「共找到 55,099 条结果」只在结果工具条里，别在整页里乱匹配
  const cntIdx = html.indexOf('countPageDiv')
  const cntSeg = cntIdx >= 0 ? html.slice(cntIdx, cntIdx + 1200) : html
  const total = toNum((cntSeg.match(/<em>\s*([\d,]+)\s*<\/em>/) || [])[1])

  const totalPages =
    Number((html.match(/data-pagenum="(\d+)"/) || [])[1]) || Math.ceil(total / PAGE_SIZE) || 1

  const items = rows.map((tr, i) => normalizeRow(tr, i, typeKey))

  return { items, total, totalPages }
}

/* ==========================================================
 * 节流队列
 * ========================================================== */

/** 每页条数：知网支持 10/20/50，取 50。
 *  本项目定位是「拿到候选 → 勾选 → 排版」，一页 50 条基本够勾，
 *  翻页次数越少，触发风控的机会越少。 */
const PAGE_SIZE = 50

/**
 * 知网对频率很敏感。实测结论：
 *   1.5 秒间隔 + 连续 3 次 → 触发验证码
 *   清空 cookie 换新会话 ID 后仍是验证码 → 风控是 IP 级，不是会话级
 *   一次无签名的 Node 请求就能把整个 IP 打回验证状态（HANDOFF §3.4）
 * 所以给到 12 秒，配合一页 50 条，正常使用只有「搜索一次」这一个请求。
 */
const enqueue = createQueue({ minGap: 12000 })

/** 单次请求超时（毫秒） */
const TIMEOUT = 25000

/** 真正发一次 HTTP 请求 */
async function requestOnce(body, page) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT)

  let resp
  try {
    resp = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        Accept: 'text/html, */*; q=0.01',
      },
      body: body.toString(),
      signal: controller.signal,
    })
  } catch (e) {
    if (e.name === 'AbortError') {
      throw new Error('知网 25 秒没响应，可能被临时限流。等几分钟再查。')
    }
    throw new Error('连不上知网：' + e.message)
  } finally {
    clearTimeout(timer)
  }

  if (resp.status === 403) {
    throw new Error('知网返回 403，当前网络被临时限制了。等 10~15 分钟再试。')
  }
  if (resp.status === 504) {
    throw new Error('知网返回 504（网关超时），这是限流信号。等几分钟再试。')
  }
  if (!resp.ok) {
    throw new Error(`知网接口返回 ${resp.status}，稍等一会儿再试`)
  }

  return { html: await resp.text(), page }
}

/**
 * 执行检索
 * @param {object} opt
 * @param {string} opt.keyword 关键词
 * @param {number} [opt.page=1] 页码（从 1 开始）
 * @param {object} [opt.filters] { type }  —— 只有类型能传到服务端
 * @param {string} [opt.order='FFD'] 排序
 */
export async function searchCnki({ keyword, page = 1, filters = {}, order = 'FFD' }) {
  const kw = String(keyword || '').trim()
  if (!kw) throw new Error('请输入关键词')

  const typeKey = filters.type && CLASSID[filters.type] ? filters.type : 'all'
  const classid = CLASSID[typeKey] || CLASSID.all
  const kuaku = typeKey === 'all' ? KUAKU_ALL : classid

  const queryJson = {
    Platform: '',
    Resource: typeKey === 'all' ? 'CROSSDB' : 'CROSSDB',
    Classid: classid,
    Products: '',
    QNode: {
      QGroup: [
        {
          Key: 'Subject',
          Title: '',
          Logic: 0,
          Items: [
            {
              Field: 'SU',
              Value: kw,
              Operator: 'TOPRANK',
              Logic: 0,
              Vector: '',
              options: {},
              Title: '主题',
            },
          ],
          ChildItems: [],
        },
      ],
    },
    ExScope: 1,
    SimpTrad: '0',
    SearchType: 2,
    Rlang: 'CHINESE',
    KuaKuCode: kuaku,
    Expands: { auc: '' },
    View: 'changeDBCh',
    // 第一页用「检索」(1)，之后翻页用「翻页」(4)。
    // 取值来自主站前端的 SearchFromId：SEARCH=1, PAGE=4。
    SearchFrom: page > 1 ? 4 : 1,
  }

  const body = new URLSearchParams({
    boolSearch: 'true',
    QueryJson: JSON.stringify(queryJson),
    pageNum: String(page),
    pageSize: String(PAGE_SIZE),
    sortField: String(order || 'FFD'),
    sortType: 'DESC',
    dstyle: 'listmode',
    productStr: '',
    aside: `(主题：${kw})`,
    searchFrom: '资源范围：总库',
    subject: '',
    language: '',
    uniplatform: '',
    CurPage: String(page),
  })

  const { html } = await enqueue(() => requestOnce(body, page))
  const { items, total, totalPages } = parseGridHtml(html, typeKey)

  return {
    items,
    total,
    page,
    pageSize: PAGE_SIZE,
    totalPages,
    singleKeyword: kw,
    typeKey,
  }
}

/** 知网检索页地址（给「在浏览器里打开」用） */
export function cnkiWebUrl(keyword) {
  return `https://kns.cnki.net/kns8s/defaultresult/index?kw=${encodeURIComponent(keyword || '')}&korder=SU`
}
