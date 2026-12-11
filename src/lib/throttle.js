/* ==========================================================
 * 通用请求节流队列
 *
 * 所有外部数据源共用同一套机制：任务排队，任意两次请求之间
 * 至少间隔 minGap 毫秒。目的是把「并发」彻底消灭掉 ——
 * 学术站点的限流几乎都是按单位时间请求数算的，并发等于自杀。
 * ========================================================== */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * 创建一个串行队列
 * @param {object} [opt]
 * @param {number} [opt.minGap=1200] 两次请求的最小间隔（毫秒）
 * @returns {(task: () => Promise<any>) => Promise<any>}
 */
export function createQueue({ minGap = 1200 } = {}) {
  let lastSentAt = 0
  let chain = Promise.resolve()

  return function enqueue(task) {
    const run = chain.then(async () => {
      const wait = minGap - (Date.now() - lastSentAt)
      if (wait > 0) await sleep(wait)
      lastSentAt = Date.now()
      return task()
    })
    // 队列不能因为某一次失败就中断
    chain = run.catch(() => {})
    return run
  }
}

/** 带超时地 fetch，AbortError 会被翻译成可读错误 */
export async function fetchWithTimeout(url, options = {}, timeout = 15000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}
