/* ==========================================================
 * Crossref 适配器（英文文献，无需登录、无需代理）
 *
 * 官方公开 API，返回 JSON，无验证码，国内可直连。
 * 覆盖 1.5 亿+ 条带 DOI 的文献（期刊、会议、图书、学位论文）。
 *
 *   GET https://api.crossref.org/works?query=..&rows=20&offset=0
 *
 * 中文文献覆盖率低，中文检索请用知网。
 * ========================================================== */

import { createQueue } from './throttle.js'

const ENDPOINT = '/api/crossref/works'

/** Crossref 有速率限制，两次请求至少隔 700 毫秒 */
const enqueue = createQueue({ minGap: 700 })

export const PAGE_SIZE = 20

/** Crossref 分页上限（offset + rows 不能超过 10000） */
const MAX_PAGES = 500

/** Crossref 的 type -> 本项目文献类型标识 */
const TYPE_MAP = {
  'journal-article': { code: 'J', label: '期刊' },
  'proceedings-article': { code: 'C', label: '会议论文' },
  book: { code: 'M', label: '专著' },
  'book-chapter': { code: 'M', label: '专著章节' },
  monograph: { code: 'M', label: '专著' },
  'edited-book': { code: 'M', label: '编著' },
  dissertation: { code: 'D', label: '学位论文' },
  report: { code: 'R', label: '报告' },
  'posted-content': { code: 'EB/OL', label: '预印本' },
  dataset: { code: 'DB', label: '数据集' },
  'peer-review': { code: 'J', label: '评审记录' },
}

export const TYPE_OPTIONS = [
  { value: '', label: '全部' },
  { value: 'journal-article', label: '期刊论文' },
  { value: 'proceedings-article', label: '会议论文' },
  { value: 'dissertation', label: '学位论文' },
  { value: 'book', label: '图书' },
]

/** 排序方式 -> Crossref sort 参数 */
export const ORDER_OPTIONS = [
  { value: 'relevance', label: '相关度' },
  { value: 'citation', label: '被引次数' },
  { value: 'date', label: '发表时间' },
]

/** 去掉 JATS 标签（Crossref 的摘要带 <jats:p> 之类） */
function stripJats(s) {
  return String(s || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 把 Crossref 的日期结构转成 { year, date } */
function pickDate(issued) {
  const parts = issued?.['date-parts']?.[0]
  if (!parts || !parts.length) return { year: '', date: '' }
  const [y, m, d] = parts
  const pad = (n) => String(n).padStart(2, '0')
  return {
    year: y ? String(y) : '',
    date: m ? `${y}-${pad(m)}${d ? `-${pad(d)}` : ''}` : y ? String(y) : '',
  }
}

/** 作者：{ given, family } -> "San Zhang" / "Zhang San" 都保持原顺序 */
function formatAuthors(list) {
  if (!Array.isArray(list)) return []
  return list
    .map((a) => {
      const family = (a.family || '').trim()
      const given = (a.given || '').trim()
      if (family && given) return `${given} ${family}`
      return family || given || (a.name || '').trim()
    })
    .filter(Boolean)
}

/** 一条 Crossref 记录 -> 本项目统一结构 */
function normalize(it, i) {
  const meta = TYPE_MAP[it.type] || { code: 'J', label: it.type || '文献' }
  const { year, date } = pickDate(it.issued)
  const title = Array.isArray(it.title) ? it.title[0] : it.title
  const container = Array.isArray(it['container-title']) ? it['container-title'][0] : it['container-title']

  return {
    id: it.DOI || `cr_${i}_${Date.now()}`,
    title: stripJats(title) || '（无题名）',
    authors: formatAuthors(it.author),
    type: meta.code,
    dbLabel: meta.label,
    journal: stripJats(container) || stripJats(it.publisher) || '',
    year,
    issue: it.issue || '',
    // 英文期刊的卷期展示成 56(13)，不加「期」字
    issueText: it.volume
      ? it.issue
        ? `${it.volume}(${it.issue})`
        : it.volume
      : it.issue
        ? `(${it.issue})`
        : '',
    date,
    volume: it.volume || '',
    pages: (it.page || '').replace(/-/g, '-'),
    summary: stripJats(it.abstract),
    keywords: Array.isArray(it.subject) ? it.subject : [],
    citations: Number(it['is-referenced-by-count'] || 0),
    downloads: 0,
    url: it.DOI ? `https://doi.org/${it.DOI}` : '',
    doi: it.DOI || '',
    source: 'crossref',
    raw: it,
  }
}

/**
 * 检索 Crossref
 * @param {object} opt
 * @param {string} opt.keyword
 * @param {number} [opt.page=1]
 * @param {object} [opt.filters] { type, yearFrom, yearTo, author }
 */
export async function searchCrossref({ keyword, page = 1, filters = {}, order = 'relevance' }) {
  const kw = String(keyword || '').trim()
  if (!kw) throw new Error('请输入关键词')

  const rows = PAGE_SIZE
  const offset = (Math.max(1, page) - 1) * rows

  const params = new URLSearchParams({
    query: kw,
    rows: String(rows),
    offset: String(offset),
    select:
      'DOI,title,author,container-title,issued,type,is-referenced-by-count,abstract,volume,issue,page,publisher,subject',
  })

  // 排序：Crossref 非 relevance 时必须同时给 order
  if (order === 'citation') {
    params.set('sort', 'is-referenced-by-count')
    params.set('order', 'desc')
  } else if (order === 'date') {
    params.set('sort', 'published')
    params.set('order', 'desc')
  }
  if (filters.type) params.set('filter', `type:${filters.type}`)

  // 年份用 from-pub-date / until-pub-date 过滤
  const dateFilters = []
  if (filters.yearFrom) dateFilters.push(`from-pub-date:${filters.yearFrom}-01-01`)
  if (filters.yearTo) dateFilters.push(`until-pub-date:${filters.yearTo}-12-31`)
  if (dateFilters.length) {
    const exist = params.get('filter')
    params.set('filter', [exist, ...dateFilters].filter(Boolean).join(','))
  }

  if (filters.author) params.set('query.author', filters.author.trim())
  if (filters.journal) params.set('query.container-title', filters.journal.trim())

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)

  let resp
  try {
    // 走串行队列，避免并发把 Crossref 惹毛
    resp = await enqueue(() =>
      fetch(`${ENDPOINT}?${params.toString()}`, { signal: controller.signal }),
    )
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Crossref 15 秒无响应，稍后再试。')
    throw new Error('连不上 Crossref：' + e.message)
  } finally {
    clearTimeout(timer)
  }

  if (resp.status === 429) {
    throw new Error('Crossref 限流了（429 Too Many Requests），请求太密。等 10 秒再查。')
  }
  if (!resp.ok) throw new Error(`Crossref 返回 ${resp.status}，稍后再试。`)

  let json
  try {
    json = await resp.json()
  } catch {
    throw new Error('Crossref 返回的不是 JSON')
  }

  const msg = json.message || {}
  const list = Array.isArray(msg.items) ? msg.items : []
  const items = list.map(normalize)
  const total = Number(msg['total-results'] || 0)

  return {
    items,
    total,
    page: Math.max(1, page),
    pageSize: rows,
    totalPages: Math.min(MAX_PAGES, Math.max(1, Math.ceil(total / rows))),
    singleKeyword: kw,
  }
}

/** 在浏览器里打开 Crossref 检索页 */
export function crossrefWebUrl(keyword) {
  return `https://search.crossref.org/?q=${encodeURIComponent(keyword || '')}`
}
