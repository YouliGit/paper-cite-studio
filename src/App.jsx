import { useState, useMemo, useCallback, useRef, useEffect } from 'react'
import { SOURCES, getSource, searchBySource, defaultOrderOf } from './lib/sources.js'
import { DEFAULT_STYLE, TYPE_LABEL, renderParts, renderPlainText } from './lib/format.js'
import { exportWord } from './lib/word.js'
import { parseSmart } from './lib/parse.js'
import { SAMPLE_ITEMS } from './data/sample.js'

/* ============================================================
 * 小工具
 * ============================================================ */

/** 12345678 -> 1234.6 万 */
function humanNumber(n) {
  const v = Number(n || 0)
  if (v >= 100000000) return (v / 100000000).toFixed(2) + ' 亿'
  if (v >= 10000) return (v / 10000).toFixed(1) + ' 万'
  return String(v)
}

/** 当前年份，用于年份筛选上限 */
const THIS_YEAR = new Date().getFullYear()

const EMPTY_FILTERS = {
  type: '',
  yearFrom: '',
  yearTo: '',
  author: '',
  journal: '',
}

const EMPTY_RESULT = {
  items: [],
  total: 0,
  page: 1,
  pageSize: 20,
  totalPages: 1,
}

/* ============================================================
 * 主应用
 * ============================================================ */

export default function App() {
  /* ---------- 检索条件 ---------- */
  const [source, setSource] = useState('cnki')
  const [query, setQuery] = useState('')
  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [order, setOrder] = useState(defaultOrderOf('cnki'))
  const [showAdv, setShowAdv] = useState(false)

  /* ---------- 结果 ---------- */
  const [result, setResult] = useState(EMPTY_RESULT)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [searched, setSearched] = useState(false)
  const [lastQuery, setLastQuery] = useState('')
  /* ---------- 选择与导出 ---------- */
  const [selected, setSelected] = useState(() => new Set())
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [style, setStyle] = useState(DEFAULT_STYLE)
  const [toast, setToast] = useState('')
  const toastTimer = useRef(null)

  /* ---------- 粘贴导入 ---------- */
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteText, setPasteText] = useState('')

  /* ---------- 移动端筛选抽屉 ---------- */
  const [sidebarOpen, setSidebarOpen] = useState(false)

  const showToast = useCallback((msg) => {
    setToast(msg)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 2400)
  }, [])

  useEffect(() => () => clearTimeout(toastTimer.current), [])

  /* ---------- 检索：节流队列 + 页缓存 + 预取 ---------- */

  const pageCache = useRef(new Map()) // pageNo -> 该页结果
  const pendingPages = useRef(new Map()) // 指纹#页码 -> Promise
  const sessionKey = useRef('') // 当前检索条件指纹
  const failStreak = useRef(0) // 连续失败次数，用来关掉预取
  const [cacheTick, setCacheTick] = useState(0)

  /** 滑动窗口上限：最多缓存 10 页 */
  const CACHE_MAX = 10

  /** 丢弃离当前页最远的页，把缓存压回 CACHE_MAX 以内 */
  function trimCache(current) {
    const c = pageCache.current
    while (c.size > CACHE_MAX) {
      let far = null
      let farD = -1
      for (const k of c.keys()) {
        const d = Math.abs(k - current)
        if (d > farD) {
          farD = d
          far = k
        }
      }
      if (far === null) break
      c.delete(far)
    }
  }

  /** 取某一页；同一条件 + 同一页只发一次请求 */
  const fetchPage = useCallback(
    (pageNo, kw, fp) => {
      const key = `${fp}#${pageNo}`
      const hit = pendingPages.current.get(key)
      if (hit) return hit

      const p = searchBySource(source, { keyword: kw, page: pageNo, filters, order })
        .then((r) => {
          pageCache.current.set(pageNo, r)
          trimCache(pageNo)
          failStreak.current = 0
          setCacheTick((t) => t + 1)
          return r
        })
        .finally(() => pendingPages.current.delete(key))

      pendingPages.current.set(key, p)
      return p
    },
    [filters, source, order],
  )

  /** 静默预取后面几页；连续失败两次就停手，不再白白消耗额度
   *  每个源可单独配置 prefetch 页数，知网是 0（反爬太敏感，禁止预取） */
  const prefetchAround = useCallback(
    (pageNo, kw, fp) => {
      const n = getSource(source).prefetch ?? 2
      if (n <= 0) return
      if (failStreak.current >= 2) return
      for (let d = 1; d <= n; d++) {
        const p = pageNo + d
        if (p > 500) break
        if (pageCache.current.has(p)) continue
        fetchPage(p, kw, fp).catch(() => {
          failStreak.current += 1
        })
      }
    },
    [fetchPage, source],
  )

  /** 放弃当前会话的页缓存（粘贴导入、示例数据这类直接改列表的场景） */
  const invalidateCache = useCallback(() => {
    pageCache.current.clear()
    pendingPages.current.clear()
    sessionKey.current = ''
    failStreak.current = 0
  }, [])

  /** 切换数据源：各源的文献类型取值不通用，类型筛选和排序都必须重置 */
  const handleSourceChange = (id) => {
    if (id === source) return
    setSource(id)
    setOrder(defaultOrderOf(id))
    invalidateCache()
    setFilters((f) => ({ ...f, type: '' }))
    setResult(EMPTY_RESULT)
    setSearched(false)
    setError('')
    setSelected(new Set())
  }

  /** 换排序等于换了一次检索，缓存全部作废后自动从第 1 页重取 */
  const autoSearchOnOrder = useRef(false)
  const handleOrderChange = (v) => {
    if (v === order) return
    autoSearchOnOrder.current = true
    setOrder(v)
    invalidateCache()
  }

  const doSearch = useCallback(
    async (pageNo = 1) => {
      const kw = query.trim()
      if (!kw) {
        showToast('请先输入关键词')
        return
      }
      const fp = [
        source,
        kw,
        filters.type,
        filters.yearFrom,
        filters.yearTo,
        filters.author,
        filters.journal,
        order,
      ].join('|')

      // 换条件 = 换检索，旧页缓存全部作废
      if (fp !== sessionKey.current) {
        sessionKey.current = fp
        pageCache.current.clear()
        pendingPages.current.clear()
        failStreak.current = 0
        setSelected(new Set())
      }

      setSidebarOpen(false)

      // 命中缓存：0 延迟，不发任何请求
      const cached = pageCache.current.get(pageNo)
      if (cached) {
        setResult(cached)
        setSearched(true)
        setLastQuery(kw)
        if (pageNo === 1) setSelected(new Set())
        prefetchAround(pageNo, kw, fp)
        return
      }

      setLoading(true)
      setError('')
      try {
        const r = await fetchPage(pageNo, kw, fp)
        setResult(r)
        setSearched(true)
        setLastQuery(kw)
        if (pageNo === 1) setSelected(new Set())
        prefetchAround(pageNo, kw, fp)
      } catch (e) {
        console.error(e)
        failStreak.current += 1
        setError(e.message || '检索失败')
      } finally {
        setLoading(false)
      }
    },
    [query, filters, source, order, showToast, fetchPage, prefetchAround],
  )

  /* 用户手动换了排序 → 自动按新排序重查第 1 页；切数据源不触发 */
  useEffect(() => {
    if (!autoSearchOnOrder.current) return
    autoSearchOnOrder.current = false
    if (query.trim()) doSearch(1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order])

  /* ---------- 结果列表：排序交给数据源，这里不再本地重排 ---------- */

  const shownItems = result.items

  /* ---------- 页码条：当前页 ±2，两端补首尾，中间用省略号 ---------- */

  const pageNumbers = useMemo(() => {
    const total = result.totalPages
    const cur = result.page
    const set = new Set([1, total])
    for (let i = cur - 2; i <= cur + 2; i++) {
      if (i >= 1 && i <= total) set.add(i)
    }
    const sorted = [...set].sort((a, b) => a - b)
    const out = []
    let prev = 0
    for (const n of sorted) {
      if (prev && n - prev > 1) out.push('...')
      out.push(n)
      prev = n
    }
    return out
    // cacheTick 只是为了让「已缓存」标记跟着后台预取刷新
  }, [result.totalPages, result.page, cacheTick])

  /* ---------- 选择 ---------- */

  const toggleOne = (id) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const allChecked = shownItems.length > 0 && shownItems.every((it) => selected.has(it.id))
  const someChecked = shownItems.some((it) => selected.has(it.id)) && !allChecked

  const toggleAll = () => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (allChecked) shownItems.forEach((it) => next.delete(it.id))
      else shownItems.forEach((it) => next.add(it.id))
      return next
    })
  }

  /** 已选文献：跨页保留，按勾选顺序导出 */
  const [seenMap, setSeenMap] = useState(() => new Map())

  useEffect(() => {
    if (!result.items.length) return
    setSeenMap((prev) => {
      const m = new Map(prev)
      result.items.forEach((x) => m.set(x.id, x))
      return m
    })
  }, [result.items])

  const selectedItems = useMemo(
    () => [...selected].map((id) => seenMap.get(id)).filter(Boolean),
    [selected, seenMap],
  )

  /* ---------- 操作 ---------- */

  const openPaper = (item) => {
    if (item.url) window.open(item.url, '_blank', 'noopener')
    else showToast('这条没有可打开的原文链接')
  }

  const copyRefs = async () => {
    if (!selectedItems.length) return
    const text = renderPlainText(selectedItems, style)
    try {
      await navigator.clipboard.writeText(text)
      showToast(`已复制 ${selectedItems.length} 条参考文献`)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = text
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
      showToast('已复制到剪贴板')
    }
  }

  const doExportWord = async () => {
    if (!selectedItems.length) return
    try {
      await exportWord(selectedItems, style, '参考文献.docx')
      showToast('Word 已导出')
    } catch (e) {
      console.error(e)
      showToast('导出失败：' + e.message)
    }
  }

  const doImport = () => {
    const { items: parsed, failed } = parseSmart(pasteText)
    if (!parsed.length) {
      showToast('没解析出文献，检查一下格式')
      return
    }
    invalidateCache()
    setResult({ ...EMPTY_RESULT, items: parsed, total: parsed.length, totalPages: 1 })
    setSelected(new Set())
    setSearched(true)
    setPasteOpen(false)
    setPasteText('')
    showToast(`已导入 ${parsed.length} 条${failed.length ? `，${failed.length} 行未识别` : ''}`)
  }

  const previewParts = useMemo(() => renderParts(selectedItems, style), [selectedItems, style])
  const activeFilterCount = Object.values(filters).filter(Boolean).length

  /* ---------- 渲染 ---------- */

  return (
    <div className="app">
      {/* ================= 顶栏 ================= */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">引</div>
          <span>引文工坊</span>
          <span className="brand-sub">学术文献引用格式工作台</span>
        </div>
        <div className="topbar-spacer" />
        <span className="topbar-meta">v0.3 · 四个数据源</span>
        <button className="btn btn-sm btn-ghost" onClick={() => setPasteOpen(true)}>
          粘贴导入
        </button>
      </header>

      {/* ================= 搜索区 ================= */}
      <section className="searcharea">
        <div className="search-row">
          <div className="source-picker">
            <select
              className="source-select"
              value={source}
              onChange={(e) => handleSourceChange(e.target.value)}
              title="切换数据源"
            >
              {SOURCES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          <div className="search-box">
            <span className="search-icon">🔍</span>
            <input
              className="search-input"
              placeholder={
                source === 'crossref'
                  ? '输入英文关键词，比如：deep learning image recognition'
                  : '输入关键词，比如：深度学习 图像识别'
              }
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') doSearch(1)
              }}
              autoFocus
            />
          </div>
          <button className="btn btn-primary" onClick={() => doSearch(1)} disabled={loading}>
            {loading ? '查找中…' : '查 找'}
          </button>

          {getSource(source).orders.length > 0 && (
            <select
              className="order-select"
              value={order}
              onChange={(e) => handleOrderChange(e.target.value)}
              title="结果排序方式（换排序会重新检索）"
            >
              {getSource(source).orders.map((o) => (
                <option key={o.value} value={o.value}>
                  按{o.label}
                </option>
              ))}
            </select>
          )}

          <button className="btn filter-toggle-btn" onClick={() => setSidebarOpen(true)}>
            条件{activeFilterCount ? ` (${activeFilterCount})` : ''}
          </button>
        </div>

        <div className="search-hint">
          <span className="chip">数据源：{getSource(source).label}</span>
          <span>{getSource(source).note}</span>
        </div>

        {result.orderFallback && (
          <div className="source-warn">
            ⚠ 知网的「相关度」排序这次算到超时了（该排序经常挂起，网页版也一样），
            已自动改用「按被引次数」排序，所以排在最前面的是高被引文献而不是最新文献。
            想按时间看就手动切到「按发表时间」。
          </div>
        )}

        {getSource(source).warning && (
          <div className="source-warn">⚠ {getSource(source).warning}</div>
        )}
      </section>

      {/* ================= 主体 ================= */}
      <div className="main">
        {/* 左侧：检索条件 */}
        <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
          <div className="sidebar-head">
            <span className="sidebar-title">检索条件</span>
            {activeFilterCount > 0 && (
              <button className="filter-clear" onClick={() => setFilters(EMPTY_FILTERS)}>
                清除
              </button>
            )}
          </div>

          {getSource(source).filterNote && (
            <div className="filter-note">{getSource(source).filterNote}</div>
          )}

          <div className="filter-group">
            <div className="filter-group-title">文献类型</div>
            {getSource(source).types.map((opt) => (
              <label className="filter-option" key={opt.value}>
                <input
                  type="radio"
                  name="doctype"
                  checked={filters.type === opt.value}
                  onChange={() => setFilters({ ...filters, type: opt.value })}
                />
                <span>{opt.label}</span>
              </label>
            ))}
          </div>

          {getSource(source).filterSupport?.year !== false && (
          <div className="filter-group">
            <div className="filter-group-title">发表年份</div>
            <div className="range-row">
              <input
                type="number"
                placeholder="起"
                min="1915"
                max={THIS_YEAR}
                value={filters.yearFrom}
                onChange={(e) => setFilters({ ...filters, yearFrom: e.target.value })}
              />
              <span className="range-dash">—</span>
              <input
                type="number"
                placeholder="止"
                min="1915"
                max={THIS_YEAR}
                value={filters.yearTo}
                onChange={(e) => setFilters({ ...filters, yearTo: e.target.value })}
              />
            </div>
            <div className="quick-years">
              {[3, 5, 10].map((n) => (
                <button
                  key={n}
                  className="quick-year"
                  onClick={() =>
                    setFilters({ ...filters, yearFrom: String(THIS_YEAR - n + 1), yearTo: String(THIS_YEAR) })
                  }
                >
                  近{n}年
                </button>
              ))}
            </div>
          </div>
          )}

          {getSource(source).filterSupport?.author !== false && (
          <div className="filter-group">
            <div className="filter-group-title">作者</div>
            <input
              className="filter-input"
              placeholder="如：张钹"
              value={filters.author}
              onChange={(e) => setFilters({ ...filters, author: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') doSearch(1)
              }}
            />
          </div>
          )}

          {getSource(source).filterSupport?.journal !== false && (
          <div className="filter-group">
            <div className="filter-group-title">来源（刊名）</div>
            <input
              className="filter-input"
              placeholder="如：计算机学报"
              value={filters.journal}
              onChange={(e) => setFilters({ ...filters, journal: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') doSearch(1)
              }}
            />
          </div>
          )}

          <div className="sidebar-foot">
            <button className="btn btn-primary btn-block" onClick={() => doSearch(1)} disabled={loading}>
              {loading ? '查找中…' : '按条件查找'}
            </button>
          </div>
        </aside>

        <div
          className={`sidebar-mask ${sidebarOpen ? 'open' : ''}`}
          onClick={() => setSidebarOpen(false)}
        />

        {/* 右侧：结果 */}
        <div className="content">
          <div className="content-head">
            <span className="result-count">
              {searched ? (
                <>
                  {result.total < 0 ? (
                    <>
                      已加载 <b>{result.items.length}</b> 条
                      <span style={{ color: 'var(--muted)' }}> · 该源不提供总数</span>
                    </>
                  ) : (
                    <>
                      找到 <b>{humanNumber(result.total)}</b> 条
                    </>
                  )}
                  {result.totalPages > 1 && (
                    <span style={{ color: 'var(--muted)' }}>
                      {' '}
                      · 第 {result.page}/{result.totalPages} 页
                    </span>
                  )}
                </>
              ) : (
                <span style={{ color: 'var(--muted)' }}>输入关键词开始查找</span>
              )}
            </span>
            <div className="content-head-spacer" />
            {searched && result.items.length > 0 && (
              <label className="selectall">
                <input
                  type="checkbox"
                  checked={allChecked}
                  ref={(el) => {
                    if (el) el.indeterminate = someChecked
                  }}
                  onChange={toggleAll}
                />
                全选本页
              </label>
            )}
          </div>

          <div className="tablewrap">
            {error && (
              <div style={{ padding: '14px 16px' }}>
                <div className="notice">
                  <span style={{ flex: 1 }}>{error}</span>
                  <button
                    className="link-btn"
                    style={{ whiteSpace: 'nowrap', alignSelf: 'center' }}
                    onClick={() => {
                      setResult({
                        ...EMPTY_RESULT,
                        items: SAMPLE_ITEMS,
                        total: SAMPLE_ITEMS.length,
                        totalPages: 1,
                      })
                      setSearched(true)
                      setError('')
                      showToast('已切到示例数据')
                    }}
                  >
                    先用示例数据演示
                  </button>
                </div>
              </div>
            )}

            {loading && (
              <div className="loading-box">
                <div className="spinner" />
                <div>正在从{getSource(source).label}检索…</div>
              </div>
            )}

            {!loading && !searched && (
              <div className="empty">
                <div className="empty-icon">📚</div>
                <div className="empty-title">输入关键词，点「查找」</div>
                <div className="empty-sub">
                  当前数据源：{getSource(source).label}。勾选需要的文献后，可以一键生成参考文献并导出 Word。
                </div>
                <button className="btn btn-sm" style={{ marginTop: 14 }} onClick={() => { setQuery(source === 'cnki' ? '人工智能' : 'deep learning'); doSearch(1) }}>
                  试试搜索「{source === 'cnki' ? '人工智能' : 'deep learning'}」
                </button>
              </div>
            )}

            {!loading && searched && result.items.length === 0 && !error && (
              <div className="empty">
                <div className="empty-title">没有找到结果</div>
                <div className="empty-sub">换个关键词，或者放宽筛选条件（比如去掉年份限制）</div>
              </div>
            )}

            {!loading && result.items.length > 0 && (
              <table className="list">
                <thead>
                  <tr>
                    <th className="col-check" />
                    <th>题名 / 作者</th>
                    <th className="hide-md">来源</th>
                    <th>年份</th>
                    <th className="hide-md">类型</th>
                    <th className="hide-md hide-sm">被引</th>
                    <th className="hide-md hide-sm">下载</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {shownItems.map((it) => {
                    const isSel = selected.has(it.id)
                    return (
                      <tr key={it.id} className={isSel ? 'selected' : ''}>
                        <td className="col-check">
                          <input type="checkbox" checked={isSel} onChange={() => toggleOne(it.id)} />
                        </td>
                        <td className="title-cell">
                          <button
                            className="paper-title"
                            onClick={() => openPaper(it)}
                            title="点击打开原文页面核对"
                          >
                            {it.title}
                          </button>
                          <div className="paper-meta">
                            <span>
                              {(it.authors || []).slice(0, 5).join(' / ') || '作者未知'}
                              {(it.authors || []).length > 5 ? ' 等' : ''}
                            </span>
                            {it.keywords?.length > 0 && (
                              <span className="kw">{it.keywords.slice(0, 3).join(' · ')}</span>
                            )}
                          </div>
                        </td>
                        <td className="hide-md">
                          {it.journal || '—'}
                          {it.issueText && (
                            <span style={{ color: 'var(--muted)' }}> {it.issueText}</span>
                          )}
                        </td>
                        <td className="year-badge">{it.year || '—'}</td>
                        <td className="hide-md">
                          <span className={`type-badge t-${it.type}`}>{it.dbLabel || TYPE_LABEL[it.type]}</span>
                        </td>
                        <td
                          className="hide-md hide-sm"
                          style={{ color: 'var(--muted)', fontVariantNumeric: 'tabular-nums' }}
                        >
                          {it.citations || 0}
                        </td>
                        <td
                          className="hide-md hide-sm"
                          style={{ color: 'var(--muted)', fontVariantNumeric: 'tabular-nums' }}
                        >
                          {it.downloads || 0}
                        </td>
                        <td>
                          <button className="link-btn" onClick={() => openPaper(it)}>
                            {getSource(it.source).short} ↗
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* 分页 */}
          {result.totalPages > 1 && !loading && (
            <div className="pagebar">
              <button
                className="btn btn-sm"
                disabled={result.page <= 1}
                onClick={() => doSearch(result.page - 1)}
              >
                ‹ 上一页
              </button>

              <div className="page-nums">
                {pageNumbers.map((p, i) =>
                  p === '...' ? (
                    <span className="page-dots" key={`dots-${i}`}>
                      …
                    </span>
                  ) : (
                    <button
                      key={p}
                      className={[
                        'page-num',
                        p === result.page ? 'cur' : '',
                        pageCache.current.has(p) ? 'ready' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      onClick={() => doSearch(p)}
                      title={
                        pageCache.current.has(p) ? '已在本地缓存，点击秒开' : '点击加载该页'
                      }
                    >
                      {p}
                    </button>
                  ),
                )}
              </div>

              <button
                className="btn btn-sm"
                disabled={result.page >= result.totalPages}
                onClick={() => doSearch(result.page + 1)}
              >
                下一页 ›
              </button>
              <span className="page-total">
                {result.total < 0 ? '总数未知' : `共 ${humanNumber(result.total)} 条`}
                {pageCache.current.size > 1 && (
                  <span className="cache-note"> · 本地已缓存 {pageCache.current.size} 页</span>
                )}
              </span>
            </div>
          )}

          {/* 底部已选条 */}
          <div className="bottombar">
            <span className="selected-info">
              已选 <b>{selectedItems.length}</b> 篇
            </span>
            {selectedItems.length > 0 && (
              <button className="link-btn" onClick={() => setSelected(new Set())}>
                清空
              </button>
            )}
            <div className="bottombar-spacer" />
            <button
              className="btn btn-sm"
              disabled={!selectedItems.length}
              onClick={() => setDrawerOpen(true)}
            >
              预览
            </button>
            <button
              className="btn btn-sm btn-primary"
              disabled={!selectedItems.length}
              onClick={() => setDrawerOpen(true)}
            >
              生成参考文献 →
            </button>
          </div>
        </div>
      </div>

      {/* ================= 右侧抽屉 ================= */}
      <div className={`overlay ${drawerOpen ? 'open' : ''}`} onClick={() => setDrawerOpen(false)} />
      <aside className={`drawer ${drawerOpen ? 'open' : ''}`}>
        <div className="drawer-head">
          <div>
            <div className="drawer-title">参考文献</div>
            <div className="drawer-sub">GB/T 7714-2015 顺序编码制 · 共 {selectedItems.length} 条</div>
          </div>
          <button className="drawer-close" onClick={() => setDrawerOpen(false)}>
            ✕
          </button>
        </div>

        <div className="drawer-body">
          {selectedItems.length === 0 ? (
            <div className="empty">
              <div className="empty-title">还没选文献</div>
              <div className="empty-sub">关掉这个面板，在列表里勾选要引用的文献</div>
            </div>
          ) : (
            <>
              <div className="ref-preview">
                {style.showTitle && (
                  <div
                    className="ref-title"
                    style={{
                      fontFamily: style.titleFont,
                      fontSize: `${(style.titleSize || 16) * 1.333}px`,
                      fontWeight: style.titleBold === false ? 400 : 700,
                      textAlign: style.titleAlign === 'left' ? 'left' : 'center',
                    }}
                  >
                    参考文献
                  </div>
                )}
                <div
                  className="ref-list"
                  style={{
                    fontFamily: style.bodyFont,
                    fontSize: `${(style.bodySize || 10.5) * 1.333}px`,
                    lineHeight:
                      style.lineMode === 'exact'
                        ? `${(style.lineHeight || 20) * 1.333}px`
                        : String(style.lineMultiple || 1.67),
                  }}
                >
                  {previewParts.map((p) => (
                    <div
                      className="ref-item"
                      key={p.num}
                      style={{
                        paddingLeft: `${(style.hangingPt || 22) * 1.333}px`,
                        textIndent: `${-(style.hangingPt || 22) * 1.333}px`,
                      }}
                    >
                      <span className="ref-num">{p.num}</span> {p.body}
                    </div>
                  ))}
                </div>
              </div>

              <div className="panel">
                <div className="panel-title">⚙ 排版设置</div>
                <div className="field-grid">
                  <div className="field">
                    <label>标题字体</label>
                    <select
                      value={style.titleFont}
                      onChange={(e) => setStyle({ ...style, titleFont: e.target.value })}
                    >
                      <option>黑体</option>
                      <option>宋体</option>
                      <option>楷体</option>
                      <option>微软雅黑</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>标题字号（磅）</label>
                    <input
                      type="number"
                      step="0.5"
                      value={style.titleSize}
                      onChange={(e) => setStyle({ ...style, titleSize: Number(e.target.value) })}
                    />
                  </div>
                  <div className="field">
                    <label>正文字体</label>
                    <select
                      value={style.bodyFont}
                      onChange={(e) => setStyle({ ...style, bodyFont: e.target.value })}
                    >
                      <option>宋体</option>
                      <option>仿宋</option>
                      <option>楷体</option>
                      <option>黑体</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>正文字号（磅）</label>
                    <input
                      type="number"
                      step="0.5"
                      value={style.bodySize}
                      onChange={(e) => setStyle({ ...style, bodySize: Number(e.target.value) })}
                    />
                  </div>
                  <div className="field">
                    <label>行距方式</label>
                    <select
                      value={style.lineMode}
                      onChange={(e) => setStyle({ ...style, lineMode: e.target.value })}
                    >
                      <option value="multiple">多倍行距</option>
                      <option value="exact">固定值</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>{style.lineMode === 'exact' ? '行距（磅）' : '倍数'}</label>
                    {style.lineMode === 'exact' ? (
                      <input
                        type="number"
                        step="0.5"
                        value={style.lineHeight}
                        onChange={(e) => setStyle({ ...style, lineHeight: Number(e.target.value) })}
                      />
                    ) : (
                      <input
                        type="number"
                        step="0.01"
                        value={style.lineMultiple}
                        onChange={(e) =>
                          setStyle({ ...style, lineMultiple: Number(e.target.value) })
                        }
                      />
                    )}
                  </div>
                  <div className="field">
                    <label>悬挂缩进（磅）</label>
                    <input
                      type="number"
                      step="1"
                      value={style.hangingPt}
                      onChange={(e) => setStyle({ ...style, hangingPt: Number(e.target.value) })}
                    />
                  </div>
                  <div className="field">
                    <label>作者超过几位用「等」</label>
                    <input
                      type="number"
                      step="1"
                      value={style.maxAuthors}
                      onChange={(e) => setStyle({ ...style, maxAuthors: Number(e.target.value) })}
                    />
                  </div>
                  <div className="field">
                    <label>标点</label>
                    <select
                      value={style.punct}
                      onChange={(e) => setStyle({ ...style, punct: e.target.value })}
                    >
                      <option value="half">半角（国标原样）</option>
                      <option value="full">全角（部分学校要求）</option>
                    </select>
                  </div>
                </div>
                <div className="checkrow">
                  <label className="checkline">
                    <input
                      type="checkbox"
                      checked={style.showTitle}
                      onChange={(e) => setStyle({ ...style, showTitle: e.target.checked })}
                    />
                    输出「参考文献」标题
                  </label>
                  <label className="checkline">
                    <input
                      type="checkbox"
                      checked={style.titleBold !== false}
                      onChange={(e) => setStyle({ ...style, titleBold: e.target.checked })}
                    />
                    标题加粗
                  </label>
                  <label className="checkline">
                    <input
                      type="checkbox"
                      checked={style.titleAlign !== 'left'}
                      onChange={(e) =>
                        setStyle({ ...style, titleAlign: e.target.checked ? 'center' : 'left' })
                      }
                    />
                    标题居中
                  </label>
                  <label className="checkline">
                    <input
                      type="checkbox"
                      checked={style.autoNumber !== false}
                      onChange={(e) => setStyle({ ...style, autoNumber: e.target.checked })}
                    />
                    Word 自动编号（增删条目自动重排）
                  </label>
                  <label className="checkline">
                    <input
                      type="checkbox"
                      checked={style.addDoi}
                      onChange={(e) => setStyle({ ...style, addDoi: e.target.checked })}
                    />
                    条目末尾追加 DOI
                  </label>
                </div>
              </div>

              <div style={{ marginTop: 14 }}>
                <div className="notice notice-info">
                  学校要求不一样（字号、行距、缩进、作者数量），这里调好之后，预览和导出的 Word
                  会同步变化。
                </div>
              </div>
            </>
          )}
        </div>

        <div className="drawer-foot">
          <button className="btn btn-sm" onClick={copyRefs} disabled={!selectedItems.length}>
            复制纯文本
          </button>
          <div style={{ flex: 1 }} />
          <button className="btn btn-sm btn-primary" onClick={doExportWord} disabled={!selectedItems.length}>
            导出 Word（已排版）
          </button>
        </div>
      </aside>

      {/* ================= 粘贴导入 ================= */}
      <div
        className={`modal ${pasteOpen ? 'open' : ''}`}
        onClick={(e) => {
          if (e.target === e.currentTarget) setPasteOpen(false)
        }}
      >
        <div className="modal-card">
          <div className="modal-head">
            <div className="modal-title">粘贴导入</div>
            <div className="modal-sub">
              在文献站点的结果页点「导出」或「引用」，复制整段文字，粘到下面。一行一条。
            </div>
          </div>
          <div className="modal-body">
            <textarea
              className="paste-area"
              placeholder={`[1]张钹,朱军,苏航.迈向第三代人工智能[J].中国科学:信息科学,2020,50(09):1281-1302.\n[2]周志华.机器学习[M].北京:清华大学出版社,2016.`}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
            />
            <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
              <button
                className="btn btn-sm"
                onClick={async () => {
                  try {
                    const t = await navigator.clipboard.readText()
                    if (t) setPasteText(t)
                    else showToast('剪贴板是空的')
                  } catch {
                    showToast('浏览器不允许读剪贴板，请手动 Ctrl+V')
                  }
                }}
              >
                从剪贴板读取
              </button>
              <button className="btn btn-sm" onClick={() => setPasteText('')}>
                清空
              </button>
            </div>
          </div>
          <div className="modal-foot">
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>解析结果会替换当前列表</span>
            <div style={{ flex: 1 }} />
            <button className="btn btn-sm" onClick={() => setPasteOpen(false)}>
              取消
            </button>
            <button className="btn btn-sm btn-primary" onClick={doImport} disabled={!pasteText.trim()}>
              解析导入
            </button>
          </div>
        </div>
      </div>

      <div className={`toast ${toast ? 'show' : ''}`}>{toast}</div>
    </div>
  )
}
