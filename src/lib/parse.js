/* ==========================================================
 * 文本 -> 文献条目的解析器
 *
 * 主战场：知网「导出/参考文献」出来的标准 GB/T 7714 文本。
 * 兜底：从知网结果页整页复制出来的松散文本。
 *
 * 设计原则：解析失败不吞数据，把有问题的行单独报出来让用户看。
 * ========================================================== */

const TYPE_ALT = 'J|M|D|C|N|R|S|P|G|Z|DB|CP|EB\\/OL'
const TAG_RE = new RegExp(`\\[\\s*(${TYPE_ALT})\\s*\\]`, 'i')

/** 去掉行首的 [1] / 1. / 1、 / (1) 之类编号 */
function stripIndex(line) {
  return line
    .replace(/^\s*[\[［(（]\s*\d+\s*[\]］)）]\s*/, '')
    .replace(/^\s*\d+\s*[.．、)）]\s*/, '')
    .replace(/^\s*\d+\s+/, '')
    .trim()
}

/** 按中英文逗号/分号切分作者，并剔除「等」「et al」这类占位词 */
function splitAuthors(s) {
  return String(s || '')
    .split(/[,，;；]/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => x.replace(/\s+/g, ' '))
    .filter((x) => !/^(等|等等|et\s*al\.?|etal)$/i.test(x))
}

/** 解析最右一段「2020,50(09):1281-1302」 */
function parseVolIssuePages(seg) {
  const out = {}
  if (!seg) return out
  let s = seg.trim().replace(/[.．。]$/, '')

  // 页码
  const pageMatch = s.match(/[:：]\s*([0-9A-Za-z]+(?:\s*[-–—]\s*[0-9A-Za-z]+)?)$/)
  if (pageMatch) {
    out.pages = pageMatch[1].replace(/\s*[-–—]\s*/, '-')
    s = s.slice(0, pageMatch.index)
  }
  // 卷(期)
  const vi = s.match(/^([^()（）]*)[(（]([^)）]+)[)）]$/)
  if (vi) {
    if (vi[1].trim()) out.volume = vi[1].trim()
    out.issue = vi[2].trim()
    s = ''
  } else if (/^\d+$/.test(s.trim())) {
    out.volume = s.trim()
    s = ''
  }
  return out
}

/**
 * 解析单行 GB/T 7714
 * 例：张钹,朱军,苏航.迈向第三代人工智能[J].中国科学:信息科学,2020,50(09):1281-1302.
 */
export function parseLine(line) {
  const raw = stripIndex(line)
  if (!raw || raw.length < 4) return null

  const m = raw.match(TAG_RE)
  if (!m) return null

  const type = m[1].toUpperCase()
  const head = raw.slice(0, m.index).trim()
  const tail = raw.slice(m.index + m[0].length).trim().replace(/^[.．。]\s*/, '')

  // head = 作者 + 题名
  const firstDot = head.search(/[.．]/)
  let authors = []
  let title = head
  if (firstDot > 0) {
    authors = splitAuthors(head.slice(0, firstDot))
    title = head.slice(firstDot + 1).trim()
  }
  if (!title) return null

  const item = { type, title, authors }

  // ===== 期刊 =====
  if (type === 'J') {
    const segs = tail.replace(/[.．。]$/, '').split(/[,，]/)
    item.journal = (segs[0] || '').trim()
    // 从右往左找年份
    const yearIdx = segs.findIndex((x, i) => i > 0 && /(19|20)\d{2}/.test(x))
    if (yearIdx > -1) {
      const ym = segs[yearIdx].match(/(19|20)\d{2}/)
      if (ym) item.year = ym[0]
      const rest = segs.slice(yearIdx + 1).join(',')
      Object.assign(item, parseVolIssuePages(rest))
    }
    return item
  }

  // ===== 专著 / 学位论文 / 会议 =====
  if (['M', 'D', 'C', 'G', 'S'].includes(type)) {
    let body = tail.replace(/[.．。]$/, '')
    if (type === 'C' && body.includes('//')) {
      const [cn, rest] = body.split('//')
      item.journal = cn.trim()
      body = rest.trim()
    }
    const segs = body.split(/[,，]/).map((x) => x.trim()).filter(Boolean)
    // 倒数第一段通常是年份
    const yearSeg = segs.find((x) => /^(19|20)\d{2}$/.test(x))
    if (yearSeg) {
      item.year = yearSeg
      const idx = segs.indexOf(yearSeg)
      segs.splice(idx, 1)
    }
    const placeSeg = segs.join(',')
    const colon = placeSeg.search(/[:：]/)
    if (colon > -1) {
      item.place = placeSeg.slice(0, colon).trim()
      item.publisher = placeSeg.slice(colon + 1).trim()
    } else {
      item.publisher = placeSeg.trim()
    }
    return item
  }

  // ===== 电子资源 =====
  if (type === 'EB/OL' || type === 'DB' || type === 'CP') {
    const urlMatch = tail.match(/https?:\/\/[^\s，。]+/)
    if (urlMatch) item.url = urlMatch[0]
    const dm = tail.match(/\((\d{4}[-/.]\d{1,2}(?:[-/.]\d{1,2})?)\)/)
    if (dm) item.date = dm[1]
    const am = tail.match(/\[(\d{4}[-/.]\d{1,2}(?:[-/.]\d{1,2})?)\]/)
    if (am) item.accessDate = am[1]
    return item
  }

  // ===== 其它 =====
  item.journal = tail.replace(/[.．。]$/, '')
  const ym = tail.match(/(19|20)\d{2}/)
  if (ym) item.year = ym[0]
  return item
}

/**
 * 批量解析
 * @returns {{items: object[], failed: string[]}}
 */
export function parseCitations(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 6)

  const items = []
  const failed = []

  for (const line of lines) {
    const item = parseLine(line)
    if (item) {
      item.id = `id_${items.length}_${Date.now().toString(36)}`
      item.source = 'import'
      items.push(item)
    } else {
      failed.push(line.slice(0, 80))
    }
  }
  return { items, failed }
}

/**
 * 松散文本兜底：从知网结果页直接复制出来的整页文字
 * 思路：找「看起来像文献」的行组，识别 标题/作者/年份/刊名
 */
export function parseLoose(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  const items = []
  const failed = []

  for (const line of lines) {
    // 只接受含年份且长度适中的行，避免把导航文字当成文献
    if (line.length < 12 || line.length > 300) continue
    if (!/(19|20)\d{2}/.test(line)) continue
    if (/^(检索|共找到|找到|相关度|发表时间|被引|下载|下一页|上一页|排序)/.test(line)) continue

    // 形如：标题 作者 刊名 2020年09期
    const yearMatch = line.match(/(19|20)\d{2}/)
    const before = line.slice(0, yearMatch.index).trim()
    if (before.length < 6) continue

    // 用制表符或连续多空格切分更可靠
    const parts = before.split(/\t|\s{2,}/).map((x) => x.trim()).filter(Boolean)
    if (parts.length === 0) continue

    const item = {
      id: `loose_${items.length}_${Date.now().toString(36)}`,
      type: 'J',
      title: parts[0],
      authors: parts[1] ? splitAuthors(parts[1]) : [],
      journal: parts[2] || '',
      year: yearMatch[0],
      source: 'import',
    }
    items.push(item)
  }

  return { items, failed }
}

/** 智能解析：先按 GB/T 7714，失败再走松散模式 */
export function parseSmart(text) {
  const strict = parseCitations(text)
  if (strict.items.length >= 1) return strict
  return parseLoose(text)
}
