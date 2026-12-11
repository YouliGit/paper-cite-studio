/* ==========================================================
 * 数据源注册表
 *
 * 每个源必须提供:
 *   id      内部标识
 *   label   界面显示名
 *   note    一句话说明 / 限制
 *   warning 不为空时，搜索区上方会显示黄色提示条
 *   types   该源支持的文献类型选项（切换源时类型筛选要清空）
 *   orders  该源支持的排序选项；空数组表示不支持排序，界面隐藏下拉框
 *   search  检索函数，签名统一为 ({ keyword, page, filters, order }) => Promise<{...}>
 *
 * 新增一个源只要在这里加一项，并在 vite.config.js 里配好代理。
 * ========================================================== */

import {
  searchCnki,
  TYPE_OPTIONS as CNKI_TYPES,
  ORDER_OPTIONS as CNKI_ORDERS,
  cnkiWebUrl,
} from './cnki.js'
import {
  searchOpenAlex,
  TYPE_OPTIONS as OA_TYPES,
  ORDER_OPTIONS as OA_ORDERS,
  openalexWebUrl,
} from './openalex.js'
import {
  searchCrossref,
  TYPE_OPTIONS as CR_TYPES,
  ORDER_OPTIONS as CR_ORDERS,
  crossrefWebUrl,
} from './crossref.js'
import { searchScholar, TYPE_OPTIONS as GS_TYPES, scholarWebUrl } from './gscholar.js'

export const SOURCES = [
  {
    id: 'cnki',
    label: '中国知网',
    short: '知网',
    note: '知网主站全库 · 每页 50 条 · 支持类型与排序',
    warning: '',
    pageSize: 20,
    types: CNKI_TYPES,
    orders: CNKI_ORDERS,
    // 知网主站的反爬比知网空间更敏感：实测 1 分钟内 4 次请求就会弹验证码，
    // 所以这里完全关闭预取，一次操作只发一个请求。
    prefetch: 0,
    // 知网主站的 grid 接口只认单个检索条件，年份/作者/刊名没法叠加进去，
    // 硬塞第二个条件会直接返回空结果（实测）。界面上按这个开关隐藏对应输入框。
    filterSupport: { year: false, author: false, journal: false },
    filterNote:
      '知网的检索接口只接受一个检索条件，没法在关键词之外再叠加年份/作者/刊名。要限定范围请用「学术期刊/学位论文」切库，或到知网页面上用它的筛选面板。',
    search: searchCnki,
    webUrl: cnkiWebUrl,
  },
  {
    id: 'openalex',
    label: 'OpenAlex',
    short: 'OpenAlex',
    note: '2.6 亿篇全球文献 · 国内直连 · 支持排序',
    warning: '',
    pageSize: 20,
    types: OA_TYPES,
    orders: OA_ORDERS,
    search: searchOpenAlex,
    webUrl: openalexWebUrl,
  },
  {
    id: 'crossref',
    label: 'Crossref',
    short: 'Crossref',
    note: '全球 DOI 库 · 国内直连 · 支持排序',
    warning: '',
    pageSize: 20,
    types: CR_TYPES,
    orders: CR_ORDERS,
    search: searchCrossref,
    webUrl: crossrefWebUrl,
  },
  {
    id: 'gscholar',
    label: '谷歌学术',
    short: '谷歌',
    note: '每页 10 条 · 需能访问 Google · 只能按相关度',
    warning:
      '谷歌学术在中国大陆网络无法访问，且国内镜像站已大面积失效（实测 5 个全部不可用）。没有代理时请用 OpenAlex 或 Crossref。',
    pageSize: 10,
    types: GS_TYPES,
    // 谷歌不提供排序参数，只能按它自己的相关度
    orders: [],
    search: searchScholar,
    webUrl: scholarWebUrl,
  },
]

/** 按 id 取数据源，找不到就回落到知网 */
export function getSource(id) {
  return SOURCES.find((s) => s.id === id) || SOURCES[0]
}

/** 统一检索入口 */
export function searchBySource(id, opts) {
  return getSource(id).search(opts)
}

/** 某个源的默认排序值 */
export function defaultOrderOf(id) {
  return getSource(id).orders[0]?.value || ''
}
