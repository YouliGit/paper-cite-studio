import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/** 从 zip（docx）里取出指定条目，纯 Node 实现，不依赖第三方库 */
function readZipEntry(buf, target) {
  let eocd = -1
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) return null
  const cdOffset = buf.readUInt32LE(eocd + 16)
  const cdCount = buf.readUInt16LE(eocd + 10)
  let p = cdOffset
  for (let i = 0; i < cdCount; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break
    const method = buf.readUInt16LE(p + 10)
    const compSize = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const localOffset = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen)
    if (name === target) {
      const lo = localOffset
      const ln = buf.readUInt16LE(lo + 26)
      const le = buf.readUInt16LE(lo + 28)
      const start = lo + 30 + ln + le
      const raw = buf.subarray(start, start + compSize)
      return method === 0 ? raw : zlib.inflateRawSync(raw)
    }
    p += 46 + nameLen + extraLen + commentLen
  }
  return null
}

/**
 * 绝不转发的 cookie：这些是登录身份。
 *
 * 用户明确要求「不要登录」。知网在校园网/机构 IP 下会**自动**登录，
 * 浏览器里那份 document.cookie 会带 LID、Ecp_LoginStuts、c_m_LinID 等，
 * 一旦灌进代理就等于拿用户的机构账号去抓数据，必须丢弃。
 *
 * 丢弃这些不影响检索：匿名会话（SID_kns_new + Ecp_ClientId + fingerprint
 * + _wa_*）已实测能拿到 200 和完整结果。
 */
const LOGIN_COOKIE_KEYS = new Set([
  'LID',
  'Ecp_LoginStuts',
  'c_m_LinID',
  'c_m_expire',
  'Ecp_session',
  'Ecp_notFirstLogin',
  'Ecp_LoginFailTimes',
  'UserName',
])

/* ==========================================================
 * 知网会话（cookie jar）
 *
 * 为什么要有这个：
 *   浏览器里的真人在知网搜索时，请求会自动带上知网种下的会话 cookie
 *   （SID_search、cnkiUserKey 等）。知网服务端靠它识别「这是个正常的
 *   浏览会话」，不会立刻挂起。
 *   而 Vite 代理转发的是从 localhost 来的请求，浏览器不会把知网的 cookie
 *   发过来，所以代理的请求是「裸」的 —— 这正是限流一触即发的根本原因。
 *
 * 状态挂在 globalThis 上：Vite 改配置会重新 import 本模块，
 * 模块级闭包在异步回调里会失效，只有 globalThis 跨重载还在。
 * 因此这里不再定义任何模块级函数，所有逻辑内联到 configureServer / proxy.configure。
 * ========================================================== */

export default defineConfig({
  plugins: [
    react(),
    {
      // 仅开发环境：读取本地 docx 的 XML，用于分析排版格式
      name: 'dev-docx-reader',
      configureServer(server) {
        // 初始化会话单例。必须在这里做：模块级变量在 Vite 重载 config 后
        // 于异步回调里不可见，只有 globalThis 能跨重载存活。
        if (!globalThis.__CNKI_SESSION__) {
          globalThis.__CNKI_SESSION__ = {
            host: 'kns.cnki.net',
            cookies: new Map(),
            warmed: false,
            warming: false,
            lastError: '',
            lastWarmAt: 0,
          }
        }
        // 目标站点换了（历史上挂过 search.cnki.com.cn），旧 cookie 全部作废重来
        if (globalThis.__CNKI_SESSION__.host !== 'kns.cnki.net') {
          globalThis.__CNKI_SESSION__ = {
            host: 'kns.cnki.net',
            cookies: new Map(),
            warmed: false,
            warming: false,
            lastError: '',
            lastWarmAt: 0,
          }
        }

        // 从磁盘恢复上次灌进来的完整 cookie（Ecp_ClientId 等是页面 JS 种的，
        // 预热请求拿不到，只能靠人工从浏览器导一次后持久化下来）。
        const S0 = globalThis.__CNKI_SESSION__
        if (!S0.warmed && !S0.restored) {
          S0.restored = true
          try {
            const f = path.resolve(process.cwd(), '.cnki-cookie.json')
            if (fs.existsSync(f)) {
              const saved = JSON.parse(fs.readFileSync(f, 'utf8'))
              let skipped = 0
              for (const [k, v] of Object.entries(saved)) {
                if (LOGIN_COOKIE_KEYS.has(k)) {
                  skipped += 1
                  continue
                }
                S0.cookies.set(k, v)
              }
              // 顺手把磁盘上的登录态也洗掉，避免下次又被读回来
              if (skipped) {
                const clean = Object.fromEntries(
                  Object.entries(saved).filter(([k]) => !LOGIN_COOKIE_KEYS.has(k)),
                )
                try {
                  fs.writeFileSync(f, JSON.stringify(clean, null, 2))
                } catch (e) {}
                console.log(`[cnki] 已丢弃 ${skipped} 个登录态 cookie（用户要求不登录）`)
              }
              if (S0.cookies.size) {
                S0.warmed = true
                console.log(`[cnki] 从 .cnki-cookie.json 恢复 ${S0.cookies.size} 个 cookie`)
              }
            }
          } catch (e) {
            console.warn('[cnki] 恢复本地 cookie 失败：', e.message)
          }
        }

        // 启动后预热知网主站会话：像真人打开一次检索页，让服务端种下 cookie
        // （Ecp_ClientId 是知网的客户端指纹，缺了容易被判成爬虫）
        setTimeout(() => {
          const S = globalThis.__CNKI_SESSION__
          if (!S || S.warmed || S.warming) return
          S.warming = true
          S.lastWarmAt = Date.now()
          fetch('https://kns.cnki.net/kns8s/', {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
              'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
              'Upgrade-Insecure-Requests': '1',
            },
            redirect: 'follow',
          })
            .then((resp) => {
              const sc =
                typeof resp.headers.getSetCookie === 'function'
                  ? resp.headers.getSetCookie()
                  : []
              for (const line of sc) {
                const first = String(line).split(';')[0]
                const eq = first.indexOf('=')
                if (eq <= 0) continue
                S.cookies.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim())
              }
              S.warmed = true
              S.lastError = ''
              console.log(
                `[cnki] 会话预热：HTTP ${resp.status}，共 ${S.cookies.size} 个 cookie：${[
                  ...S.cookies.keys(),
                ].join(',')}`,
              )
            })
            .catch((e) => {
              S.lastError = e.message
              console.warn('[cnki] 会话预热失败：', e.message)
            })
            .finally(() => {
              S.warming = false
            })
        }, 1500)

        // 调试用：看看当前会话拿了哪些 cookie
        server.middlewares.use('/__cnki', (req, res) => {
          const S = globalThis.__CNKI_SESSION__ || { cookies: new Map(), warmed: false }
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(
            JSON.stringify({
              warmed: S.warmed,
              warming: S.warming,
              cookieCount: S.cookies.size,
              cookieNames: [...S.cookies.keys()],
              lastError: S.lastError,
            }),
          )
        })

        // 调试用：把一份完整的 cookie 串灌进会话 jar。
        // 用途：确认 403 到底是不是 cookie 缺失造成的。
        //
        // 安全约束（用户明确要求）：绝不携带任何登录身份。
        // 浏览器里那份 cookie 可能含机构 IP 自动登录产生的 LID /
        // Ecp_LoginStuts 等，一律丢弃，只保留匿名会话所需的键。
        server.middlewares.use('/__cnki-cookie', (req, res) => {
          const S = globalThis.__CNKI_SESSION__
          if (req.method !== 'POST') {
            res.statusCode = 405
            return res.end()
          }
          let raw = ''
          req.on('data', (c) => (raw += c))
          req.on('end', () => {
            // 先把历史残留的登录态清干净
            for (const k of LOGIN_COOKIE_KEYS) S.cookies.delete(k)

            const names = []
            const dropped = []
            for (const pair of raw.split(';')) {
              const i = pair.indexOf('=')
              if (i <= 0) continue
              const k = pair.slice(0, i).trim()
              if (LOGIN_COOKIE_KEYS.has(k)) {
                dropped.push(k)
                continue
              }
              S.cookies.set(k, pair.slice(i + 1).trim())
              names.push(k)
            }
            // 落盘，dev server 重启后不用再灌一遍
            try {
              fs.writeFileSync(
                path.resolve(process.cwd(), '.cnki-cookie.json'),
                JSON.stringify(Object.fromEntries(S.cookies), null, 2),
              )
            } catch (e) {
              console.warn('[cnki] 保存 cookie 失败：', e.message)
            }
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(JSON.stringify({ added: names, dropped, total: S.cookies.size }))
          })
        })

        server.middlewares.use('/__docx', (req, res) => {
          try {
            const url = new URL(req.url, 'http://localhost')
            const filePath = url.searchParams.get('path')
            const buf = fs.readFileSync(filePath)
            const doc = readZipEntry(buf, 'word/document.xml')
            const styles = readZipEntry(buf, 'word/styles.xml')
            const numbering = readZipEntry(buf, 'word/numbering.xml')
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(
              JSON.stringify({
                document: doc ? doc.toString('utf8') : null,
                styles: styles ? styles.toString('utf8') : null,
                numbering: numbering ? numbering.toString('utf8') : null,
              }),
            )
          } catch (e) {
            res.statusCode = 500
            res.end(JSON.stringify({ error: e.message }))
          }
        })

        // 仅开发环境：接收前端生成的 docx，落盘方便人工用 Word 打开核对
        server.middlewares.use('/__save-docx', (req, res) => {
          if (req.method !== 'POST') {
            res.statusCode = 405
            res.end('POST only')
            return
          }
          const chunks = []
          req.on('data', (c) => chunks.push(c))
          req.on('end', () => {
            try {
              const { name, b64 } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
              const out = `C:/Users/21237/Downloads/${name || 'out.docx'}`
              fs.writeFileSync(out, Buffer.from(b64, 'base64'))
              res.setHeader('Content-Type', 'application/json; charset=utf-8')
              res.end(JSON.stringify({ ok: true, path: out, size: fs.statSync(out).size }))
            } catch (e) {
              res.statusCode = 500
              res.end(JSON.stringify({ error: e.message }))
            }
          })
        })
      },
    },
  ],
  server: {
    port: 5273,
    strictPort: false,
    open: false,
    watch: {
      // 根目录的 zip 分发包会被 Windows 临时锁定，
      // Vite 的 fs.watch 撞上 EBUSY 会直接让 dev server 崩溃，这里排除掉
      ignored: ['**/*.zip', '**/dist/**'],
    },
    proxy: {
      // 把前端的 /api/knsi/* 转发到知网主站 kns.cnki.net
      // 注意：别换成 search.cnki.com.cn（知网空间），那是免费的公开阅读站，
      // 收录只是主站的子集，检索结果和用户在知网搜到的对不上。
      '/api/knsi': {
        target: 'https://kns.cnki.net',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/knsi/, ''),
        configure: (proxy) => {
          // 上游返回的 Set-Cookie 收进 jar（Ecp_ClientId 是关键指纹 cookie）
          proxy.on('proxyRes', (proxyRes) => {
            const S = globalThis.__CNKI_SESSION__
            if (!S) return
            const sc = proxyRes.headers['set-cookie']
            if (sc) {
              for (const line of Array.isArray(sc) ? sc : [sc]) {
                const first = String(line).split(';')[0]
                const eq = first.indexOf('=')
                if (eq <= 0) continue
                S.cookies.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim())
              }
            }
            // 403 说明会话被判定异常，清空等下次重新预热
            if (proxyRes.statusCode === 403) {
              S.cookies.clear()
              S.warmed = false
            }
          })

          proxy.on('proxyReq', (proxyReq) => {
            const S = globalThis.__CNKI_SESSION__
            proxyReq.setHeader('Origin', 'https://kns.cnki.net')
            proxyReq.setHeader('Referer', 'https://kns.cnki.net/kns8s/defaultresult/index')
            proxyReq.setHeader(
              'User-Agent',
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            )
            proxyReq.setHeader('Accept', 'text/html, */*; q=0.01')
            proxyReq.setHeader('Accept-Language', 'zh-CN,zh;q=0.9,en;q=0.8')
            proxyReq.setHeader('X-Requested-With', 'XMLHttpRequest')
            proxyReq.setHeader('Sec-Fetch-Dest', 'empty')
            proxyReq.setHeader('Sec-Fetch-Mode', 'cors')
            proxyReq.setHeader('Sec-Fetch-Site', 'same-origin')
            if (S && S.cookies.size) {
              proxyReq.setHeader(
                'Cookie',
                [...S.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
              )
            }
          })
        },
      },

      // 谷歌学术：中国大陆网络不可达，配这个只是为了让有代理时能走通
      '/api/gs': {
        target: 'https://scholar.google.com',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/gs/, ''),
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            proxyReq.setHeader(
              'User-Agent',
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            )
            proxyReq.setHeader('Accept', 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8')
            proxyReq.setHeader('Accept-Language', 'zh-CN,zh;q=0.9,en;q=0.8')
          })
        },
      },

      // Crossref：官方公开 API，无需 key
      '/api/crossref': {
        target: 'https://api.crossref.org',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/crossref/, ''),
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            // 带上 mailto 会进 Crossref 的「礼貌池」，限流更宽松
            proxyReq.setHeader(
              'User-Agent',
              'CitationWorkshop/0.3 (https://example.local; mailto:dev@example.local)',
            )
            proxyReq.setHeader('Accept', 'application/json')
          })
        },
      },

      // OpenAlex：开放学术图谱，国内可直连
      '/api/openalex': {
        target: 'https://api.openalex.org',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/openalex/, ''),
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            proxyReq.setHeader(
              'User-Agent',
              'CitationWorkshop/0.3 (mailto:dev@example.local)',
            )
            proxyReq.setHeader('Accept', 'application/json')
          })
        },
      },
    },
  },
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1500,
  },
})
