/* ==========================================================
 * 谷歌学术（Google Scholar）适配器
 *
 * ⚠️ 重要限制
 *   1. scholar.google.com 在中国大陆网络**完全不可达**（TCP 超时），
 *      必须先有能访问 Google 的网络环境，否则这个源永远报错。
 *   2. 即使网络能通，Google 的反爬会在高频请求时返回 CAPTCHA 页面。
 *      本适配器会明确识别并提示，不会假装成功。
 *   3. Google 不提供总结果数，也没有公开 API，只能解析 HTML。
 *
 * 检索 URL
 *   GET https://scholar.google.com/scholar?q=..&hl=zh-CN&start=0&as_ylo=2020
 *   start = (page-1) * 10，每页固定 10 条，最多 100 页（1000 条）
 * ========================================================== */

import { createQueue } from './throttle.js'

const ENDPOINT = '/api/gs/scholar'

/** Google 对频率极度敏感，两次请求至少隔 2.5 秒 */
const enqueue = createQueue({ minGap: 2500 })

/** 每页条数：Google 写死的，改不了 */
export const PAGE_SIZE = 10

/** Google 最多返回 1000 条 */
const MAX_PAGES = 100

/** 学术类型过滤（as_sdt） */
const SDT = {
  all: '0,5',
}

export const TYPE_OPTIONS = [
  { value: '', label: '全部' },
  { value: 'doc', label: '仅题名匹配' },
]

/** 去 HTML 标签 + 解实体 + 压空白 */
function stripTags(s) {
  return String(s || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

/** 从 "Author A, Author B - Journal, 2020, 12(3) - site.com" 里拆字段 */
function parseGsaText(raw) {
  const text = stripTags(raw)
  // Google 用 " - " 分隔三段：作者 / 来源 / 站点
  const seg = text.split(/\s+-\s+/)
  const authorPart = (seg[0] || '').trim()
  const sourcePart = (seg[1] || '').trim()
  const sitePart = (seg[2] || '').trim()

  // 作者：「张三, 李四」或「…」省略号结尾
  const authors = authorPart
    .split(/,\s*/)
    .map((x) => x.trim())
    .filter(Boolean)
    .filter((x) => x !== '…' && x !== '...')

  // 年份：从来源段里取最后一个 1900~2099 的四位数
  let year = ''
  const years = sourcePart.match(/\b(19|20)\d{2}\b/g)
  if (years && years.length) year = years[years.length - 1]

  // 期刊名：来源段里去掉年份及其之后的卷期页
  let journal = sourcePart
  if (year) {
    const idx = sourcePart.lastIndexOf(year)
    const head = sourcePart.slice(0, idx).replace(/[,，]\s*$/, '').trim()
    if (head) journal = head
  }
  journal = journal.replace(/[,，]\s*\d+\s*\(.*$/, '').trim()

  return { authors, journal, year, site: sitePart }
}

/** 解析一页 HTML */
function parseResultPage(html) {
  // 每个结果块以 <div class="gs_ri"> 开头
  const chunks = html.split('<div class="gs_ri">').slice(1)
  const items = []

  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i]

    /* ---- 标题与链接 ---- */
    const h3 = (c.match(/<h3 class="gs_rt"[^>]*>([\s\S]*?)<\/h3>/) || [])[1]
    if (!h3) continue

    const link = (h3.match(/<a[^>]+href="([^"]+)"/) || [])[1] || ''
    let title = stripTags(h3)
    // 去掉 Google 的类型标记：[PDF] [HTML] [CITATION] [B] [引用]
    title = title.replace(/^\[(PDF|HTML|CITATION|BOOK|B|引用)\]\s*/i, '').trim()

    /* ---- 作者 / 来源 / 年份 ---- */
    const gsa = (c.match(/<div class="gs_a">([\s\S]*?)<\/div>/) || [])[1] || ''
    const meta = parseGsaText(gsa)

    /* ---- 摘要片段 ---- */
    const snippet = stripTags((c.match(/<div class="gs_rs">([\s\S]*?)<\/div>/) || [])[1] || '')

    /* ---- 被引次数 ---- */
    const citeMatch =
      c.match(/Cited by\s+(\d+)/i) ||
      c.match(/被引用次数[：:]\s*(\d+)/) ||
      c.match(/被引用\s*(\d+)/)
    const citations = citeMatch ? Number(citeMatch[1]) : 0

    items.push({
      title: title || '（无题名）',
      link,
      snippet,
      citations,
      ...meta,
    })
  }

  return items
}

/** 判断是不是被 Google 拦了 */
function detectBlock(html) {
  if (/unusual traffic|detected unusual|captcha|recaptcha|并非机器人|异常流量/i.test(html)) {
    return '被 Google 拦下了：需要人机验证（CAPTCHA）。稍等一段时间，或用能正常打开 scholar.google.com 的网络环境再试。'
  }
  if (/<form[^>]+action="\/sorry\/index"/i.test(html)) {
    return 'Google 要求走「/sorry/」验证页，说明当前 IP 被判定为自动化流量。'
  }
  return null
}

/**
 * 检索谷歌学术
 * @param {object} opt
 * @param {string} opt.keyword
 * @param {number} [opt.page=1]
 * @param {object} [opt.filters] { yearFrom, yearTo }
 * @returns {Promise<{items:object[], total:number, page:number, pageSize:number, totalPages:number}>}
 */
export async function searchScholar({ keyword, page = 1, filters = {} }) {
  const kw = String(keyword || '').trim()
  if (!kw) throw new Error('请输入关键词')

  const start = (Math.max(1, page) - 1) * PAGE_SIZE
  const params = new URLSearchParams({
    q: kw,
    hl: 'zh-CN',
    as_sdt: SDT.all,
    start: String(start),
  })
  if (filters.yearFrom) params.set('as_ylo', String(filters.yearFrom))
  if (filters.yearTo) params.set('as_yhi', String(filters.yearTo))

  const url = `${ENDPOINT}?${params.toString()}`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)

  let resp
  try {
    resp = await enqueue(() => fetch(url, { signal: controller.signal }))
  } catch (e) {
    if (e.name === 'AbortError') {
      throw new Error('谷歌学术 15 秒无响应。多半是当前网络访问不了 scholar.google.com。')
    }
    throw new Error('连不上谷歌学术：' + e.message)
  } finally {
    clearTimeout(timer)
  }

  if (resp.status === 429) {
    throw new Error('谷歌学术限流（429），请求太密。等几分钟再试。')
  }
  if (!resp.ok) {
    throw new Error(
      `谷歌学术返回 ${resp.status}。${
        resp.status === 403
          ? '这是反爬拦截，需要换网络环境或稍后再试。'
          : '稍后再试。'
      }`,
    )
  }

  const html = await resp.text()

  const blocked = detectBlock(html)
  if (blocked) throw new Error(blocked)

  const raw = parseResultPage(html)

  const items = raw.map((r, i) => ({
    id: `gs_${start + i}_${r.link || r.title}`.slice(0, 120),
    title: r.title,
    authors: r.authors,
    type: 'J', // 学术不告诉我们类型，统一按期刊渲染，用户可手动改
    dbLabel: '谷歌学术',
    journal: r.journal || '',
    year: r.year || '',
    issue: '',
    issueText: '',
    date: '',
    pages: '',
    summary: r.snippet || '',
    keywords: [],
    citations: r.citations || 0,
    downloads: 0,
    url: r.link || `https://scholar.google.com/scholar?q=${encodeURIComponent(r.title)}`,
    source: 'gscholar',
    raw: r,
  }))

  return {
    items,
    // Google 不给总数；-1 表示未知，界面会显示「未提供总数」
    total: items.length === PAGE_SIZE ? -1 : start + items.length,
    page: Math.max(1, page),
    pageSize: PAGE_SIZE,
    totalPages: MAX_PAGES,
    singleKeyword: kw,
  }
}

/** 在浏览器里打开谷歌学术搜索页 */
export function scholarWebUrl(keyword) {
  return `https://scholar.google.com/scholar?q=${encodeURIComponent(keyword || '')}`
}
