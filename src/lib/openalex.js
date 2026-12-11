/* ==========================================================
 * OpenAlex 适配器（英文文献，国内直连可用）
 *
 * OpenAlex 是取代微软学术的开放学术图谱，收录 2.6 亿+ 学术作品，
 * 覆盖期刊、会议、图书、学位论文、预印本。免费、返回 JSON、
 * 无验证码、无登录。这是目前最接近「谷歌学术」的可直连替代。
 *
 *   GET https://api.openalex.org/works?search=..&per-page=20&page=1
 *
 * 中文文献仍有覆盖，但以英文为主；中文检索请优先用知网。
 * ========================================================== */

import { createQueue } from './throttle.js'

const ENDPOINT = '/api/openalex/works'

/** OpenAlex 比较宽松，但别并发 */
const enqueue = createQueue({ minGap: 400 })

export const PAGE_SIZE = 20

/** per-page 最大 200；页码不能太深（总记录数 / per-page） */
const MAX_PAGES = 500

/** OpenAlex 的 type -> 本项目类型标识 */
const TYPE_MAP = {
  article: { code: 'J', label: '期刊' },
  review: { code: 'J', label: '综述' },
  'proceedings-article': { code: 'C', label: '会议论文' },
  'conference-paper': { code: 'C', label: '会议论文' },
  book: { code: 'M', label: '专著' },
  'book-chapter': { code: 'M', label: '专著章节' },
  'reference-entry': { code: 'M', label: '条目' },
  dissertation: { code: 'D', label: '学位论文' },
  report: { code: 'R', label: '报告' },
  preprint: { code: 'EB/OL', label: '预印本' },
  dataset: { code: 'DB', label: '数据集' },
  paratext: { code: 'M', label: '附录' },
  'peer-review': { code: 'J', label: '评审' },
  editorial: { code: 'J', label: '社论' },
  letter: { code: 'J', label: '通讯' },
  erratum: { code: 'J', label: '勘误' },
  standard: { code: 'S', label: '标准' },
  'supplementary-materials': { code: 'Z', label: '补充材料' },
  other: { code: 'Z', label: '其他' },
}

export const TYPE_OPTIONS = [
  { value: '', label: '全部' },
  { value: 'article', label: '期刊论文' },
  { value: 'proceedings-article', label: '会议论文' },
  { value: 'dissertation', label: '学位论文' },
  { value: 'book', label: '图书' },
  { value: 'preprint', label: '预印本' },
]

/** 排序方式 -> OpenAlex sort 参数 */
export const ORDER_OPTIONS = [
  { value: 'relevance', label: '相关度' },
  { value: 'citation', label: '被引次数' },
  { value: 'date', label: '发表时间' },
]

/**
 * OpenAlex 的摘要存成「倒排索引」{ 词: [位置数组] }，必须重建成句子。
 * 这是他们的省空间技巧，不是加密。
 */
function rebuildAbstract(inv) {
  if (!inv || typeof inv !== 'object') return ''
  const arr = []
  for (const [word, positions] of Object.entries(inv)) {
    if (!Array.isArray(positions)) continue
    for (const p of positions) arr[p] = word
  }
  // 跳过空洞，压成正常句子
  return arr
    .filter((w) => w !== undefined)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 作者：取 authorships[].author.display_name */
function pickAuthors(work) {
  if (!Array.isArray(work.authorships)) return []
  return work.authorships
    .map((a) => a?.author?.display_name || a?.raw_author_name || '')
    .map((s) => String(s).trim())
    .filter(Boolean)
}

/** 一条 OpenAlex 记录 -> 本项目统一结构 */
function normalize(w, i) {
  const type = TYPE_MAP[w.type] || { code: 'J', label: '文献' }
  const loc = w.primary_location || {}
  const src = loc.source || {}
  const biblio = w.biblio || {}

  // 英文期刊的卷期展示成 56(13s)，不加「期」字
  const volIssue = biblio.volume
    ? biblio.issue
      ? `${biblio.volume}(${biblio.issue})`
      : biblio.volume
    : biblio.issue
      ? `(${biblio.issue})`
      : ''

  // DOI 形如 https://doi.org/10.xxxx，去掉前缀
  const doi = (w.doi || '').replace(/^https?:\/\/doi\.org\//i, '')

  // 原文链接优先级：DOI > 开放获取 PDF > OpenAlex 页面
  const url = doi
    ? `https://doi.org/${doi}`
    : w.open_access?.oa_url || w.id || ''

  return {
    id: w.id || doi || `oa_${i}_${Date.now()}`,
    title: String(w.display_name || w.title || '').trim() || '（无题名）',
    authors: pickAuthors(w),
    type: type.code,
    dbLabel: type.label,
    journal: String(src.display_name || '').trim(),
    year: w.publication_year ? String(w.publication_year) : '',
    volume: biblio.volume || '',
    issue: biblio.issue || '',
    issueText: volIssue,
    date: w.publication_date || '',
    pages: biblio.first_page
      ? biblio.last_page
        ? `${biblio.first_page}-${biblio.last_page}`
        : biblio.first_page
      : '',
    summary: rebuildAbstract(w.abstract_inverted_index),
    keywords: Array.isArray(w.keywords)
      ? w.keywords.map((k) => k.display_name).filter(Boolean)
      : Array.isArray(w.concepts)
        ? w.concepts.slice(0, 5).map((c) => c.display_name).filter(Boolean)
        : [],
    citations: Number(w.cited_by_count || 0),
    downloads: 0,
    url,
    doi,
    source: 'openalex',
    raw: w,
  }
}

/**
 * 检索 OpenAlex
 * @param {object} opt
 * @param {string} opt.keyword
 * @param {number} [opt.page=1]
 * @param {object} [opt.filters] { type, yearFrom, yearTo, author, journal }
 */
export async function searchOpenAlex({ keyword, page = 1, filters = {}, order = 'relevance' }) {
  const kw = String(keyword || '').trim()
  if (!kw) throw new Error('请输入关键词')

  const params = new URLSearchParams({
    search: kw,
    'per-page': String(PAGE_SIZE),
    page: String(Math.max(1, page)),
    // 带 mailto 进礼貌池，限流更宽松
    mailto: 'dev@example.local',
  })

  // 排序：相关度是默认行为，其他两种要显式传 sort
  if (order === 'citation') params.set('sort', 'cited_by_count:desc')
  else if (order === 'date') params.set('sort', 'publication_date:desc')

  // 过滤条件用 filter 语法，多个用逗号
  const parts = []
  if (filters.type) parts.push(`type:${filters.type}`)
  if (filters.yearFrom) parts.push(`from_publication_date:${filters.yearFrom}-01-01`)
  if (filters.yearTo) parts.push(`to_publication_date:${filters.yearTo}-12-31`)
  if (filters.journal) parts.push(`primary_location.source.display_name.search:${filters.journal.trim()}`)
  if (parts.length) params.set('filter', parts.join(','))

  if (filters.author) params.set('search', `${kw} ${filters.author.trim()}`)

  let resp
  try {
    resp = await enqueue(() =>
      fetch(`${ENDPOINT}?${params.toString()}`, { headers: { Accept: 'application/json' } }),
    )
  } catch (e) {
    throw new Error('连不上 OpenAlex：' + e.message)
  }

  if (resp.status === 429) throw new Error('OpenAlex 限流（429），等 10 秒再试。')
  if (!resp.ok) throw new Error(`OpenAlex 返回 ${resp.status}，稍后再试。`)

  let json
  try {
    json = await resp.json()
  } catch {
    throw new Error('OpenAlex 返回的不是 JSON')
  }

  const list = Array.isArray(json.results) ? json.results : []
  const items = list.map(normalize)
  const total = Number(json.meta?.count || 0)

  return {
    items,
    total,
    page: Math.max(1, page),
    pageSize: PAGE_SIZE,
    totalPages: Math.min(MAX_PAGES, Math.max(1, Math.ceil(total / PAGE_SIZE))),
    singleKeyword: kw,
  }
}

/** 在浏览器里打开 OpenAlex 检索页 */
export function openalexWebUrl(keyword) {
  return `https://openalex.org/works?search=${encodeURIComponent(keyword || '')}`
}
