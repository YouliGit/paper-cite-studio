/* ==========================================================
 * 引文格式引擎（GB/T 7714-2015 顺序编码制）
 * 纯函数，不依赖 UI。将来做 MCP / 命令行可以直接复用。
 * ========================================================== */

/** 文献类型标识 -> 中文名 */
export const TYPE_LABEL = {
  J: '期刊论文',
  M: '专著',
  D: '学位论文',
  C: '会议论文',
  N: '报纸文章',
  R: '报告',
  S: '标准',
  P: '专利',
  G: '汇编',
  DB: '数据库',
  CP: '计算机程序',
  'EB/OL': '电子资源',
  Z: '其他',
}

/** 默认排版参数：照抄本科论文常见规格（对齐用户提供的 参考文献.docx） */
export const DEFAULT_STYLE = {
  maxAuthors: 3, // 超过几位用「等」
  addDoi: false, // 是否追加 DOI
  punct: 'half', // half=半角标点 / full=全角标点
  numeric: true, // [1] 顺序编码制

  /* ---- 「参考文献」标题 ---- */
  showTitle: true,
  titleFont: '黑体',
  titleSize: 16, // 三号
  titleBold: true,
  titleAlign: 'center',
  titleBefore: 0, // 段前（磅）
  titleAfter: 12, // 段后（磅）

  /* ---- 条目正文 ---- */
  bodyFont: '宋体',
  bodySize: 10.5, // 五号
  lineMode: 'multiple', // multiple=多倍行距 / exact=固定值
  lineMultiple: 1.67, // 多倍行距倍数（Word 显示「多倍行距 1.67」）
  lineHeight: 20, // 固定行距（磅），仅 lineMode=exact 时生效
  hangingPt: 22, // 悬挂缩进（磅），22pt = 440twip，约 2 字符
  beforeSpace: 0, // 段前（磅）
  afterSpace: 0, // 段后（磅）
  autoNumber: true, // Word 里用真正的自动编号 [%1]
}

/**
 * 格式化作者
 * GB/T 7714-2015: 3 个以内全部列出，超过 3 个列前 3 个，后加「, 等」
 */
function formatAuthors(authors, max, isCn) {
  const list = (authors || []).map((a) => String(a || '').trim()).filter(Boolean)
  if (list.length === 0) return ''
  if (list.length <= max) return list.join(', ')
  return list.slice(0, max).join(', ') + (isCn ? ', 等' : ', et al')
}

/** 数字转中文类型标识（兼容用户传 'J' 或 '期刊'） */
function normalizeType(type) {
  if (!type) return 'J'
  const t = String(type).trim().toUpperCase()
  if (TYPE_LABEL[t]) return t
  const found = Object.entries(TYPE_LABEL).find(([, v]) => v === type)
  return found ? found[0] : 'J'
}

/** 去掉字符串末尾的句点，避免出现「..」 */
function trimDot(s) {
  return String(s || '').replace(/[.．。]+$/, '')
}

/**
 * 单条文献 -> 参考文献字符串
 * @param {object} item  文献对象
 * @param {object} style 排版参数
 * @returns {string}
 */
export function formatReference(item, style = DEFAULT_STYLE) {
  const s = { ...DEFAULT_STYLE, ...style }
  const half = s.punct === 'half'

  const C = half ? ', ' : '，'
  const CO = half ? ': ' : '：'
  const P = half ? '. ' : '。'
  const end = half ? '.' : '。'

  // GB/T 7714-2015：中文文献用「等」，纯拉丁字母作者用「et al」
  const latinOnly = (item.authors || []).every((a) => !/[\u4e00-\u9fa5]/.test(String(a || '')))
  const authors = formatAuthors(item.authors, s.maxAuthors, !latinOnly)
  const authorPart = authors ? authors + (half ? '. ' : '．') : ''
  const title = trimDot(item.title)
  const type = normalizeType(item.type)
  const tag = `[${type}]`
  const year = item.year || ''
  const vol = item.volume ? C + item.volume : ''
  const iss = item.issue ? `(${item.issue})` : ''
  const pages = item.pages ? CO + item.pages : ''
  const doi = s.addDoi && item.doi ? `${C}DOI: ${item.doi}` : ''

  switch (type) {
    case 'J':
      return (
        `${authorPart}${title}${tag}. ` +
        `${trimDot(item.journal) || '（刊名缺失）'}${C}${year}${vol}${iss}${pages}${doi}${end}`
      )

    case 'M':
    case 'G':
      return (
        `${authorPart}${title}${tag}. ` +
        `${item.place || '（出版地缺失）'}${CO}${item.publisher || '（出版者缺失）'}${C}${year}${pages}${doi}${end}`
      )

    case 'D': {
      const pub = item.publisher || item.journal || '（学位授予单位缺失）'
      return item.place
        ? `${authorPart}${title}${tag}. ${item.place}${CO}${pub}${C}${year}${end}`
        : `${authorPart}${title}${tag}. ${pub}${C}${year}${end}`
    }

    case 'C': {
      // GB/T 7714-2015 析出文献：
      //   作者. 题名[C]//会议录名称. 出版地: 出版者, 出版年: 页码.
      // 出版地、出版者常缺失，不能因此留下「. , 2019」这种空壳
      const conf = item.journal ? `//${trimDot(item.journal)}` : ''
      const pub = []
      if (item.place && item.publisher) pub.push(`${item.place}${CO}${item.publisher}`)
      else if (item.place) pub.push(item.place)
      else if (item.publisher) pub.push(item.publisher)
      if (year) pub.push(year)

      let head = `${tag}${conf}`
      if (pub.length) head += `. ${pub.join(C)}`

      // 页码必须跟年份绑在一起，没有年份就不写页码
      const pagePart = year && item.pages ? CO + item.pages : ''
      return `${authorPart}${title}${head}${pagePart}${end}`
    }

    case 'N': {
      // GB/T 7714：作者. 题名[N]. 报纸名, 出版日期(版次).
      const day = item.date || (item.issue && /[-/]/.test(item.issue) ? item.issue : '') || year
      return (
        `${authorPart}${title}${tag}. ` +
        `${trimDot(item.journal) || '（报纸名缺失）'}${C}${day}${item.pageNo ? `(${item.pageNo})` : ''}${end}`
      )
    }

    case 'S':
      return (
        `${item.number ? item.number + ' ' : ''}${title}${tag}. ` +
        `${item.place || '（出版地缺失）'}${CO}${item.publisher || '（出版者缺失）'}${C}${year}${end}`
      )

    case 'P':
      return (
        `${authorPart}${title}${tag}. ` +
        `${item.number ? '专利号: ' + item.number : ''}${C}${item.date || year}${end}`
      )

    case 'EB/OL':
    case 'DB':
    case 'CP': {
      // GB/T 7714-2015：(更新日期)[引用日期]. 访问路径.
      // 引用日期缺省时不能输出空的「[]」
      const updated = item.date || year
      const cited = item.accessDate || ''
      let datePart = ''
      if (updated) datePart = `(${updated})${cited ? `[${cited}]` : ''}. `
      else if (cited) datePart = `[${cited}]. `
      return `${authorPart}${title}${tag}. ${datePart}${item.url || '（链接缺失）'}${end}`
    }

    default:
      return (
        `${authorPart}${title}${tag}. ` +
        `${trimDot(item.journal)}${C}${year}${pages}${end}`
      )
  }
}

/**
 * 批量生成，自动编号
 * @returns {{index:number, text:string, item:object}[]}
 */
export function buildReferenceList(items, style = DEFAULT_STYLE) {
  return items.map((item, i) => ({
    index: i + 1,
    text: formatReference(item, style),
    item,
  }))
}

/** 渲染成可复制的纯文本 */
export function renderPlainText(items, style = DEFAULT_STYLE) {
  return buildReferenceList(items, style)
    .map((r) => `[${r.index}] ${r.text}`)
    .join('\n')
}

/** 渲染成预览用的富文本片段（保留编号独立，便于排版） */
export function renderParts(items, style = DEFAULT_STYLE) {
  return buildReferenceList(items, style).map((r) => ({
    num: `[${r.index}]`,
    body: r.text,
    raw: r.item,
  }))
}
