import { Document, Packer, Paragraph, TextRun, AlignmentType, LineRuleType } from 'docx'
import { renderParts, DEFAULT_STYLE } from './format.js'

/** 磅 -> twip（1pt = 20twip） */
const pt2twip = (pt) => Math.round(pt * 20)

/** 毫米 -> twip（1mm = 56.6929twip） */
const mm2twip = (mm) => Math.round((mm / 25.4) * 1440)

/** 自动编号的引用名，全文唯一 */
const NUM_REF = 'ref-list'

/**
 * 行距。
 * - multiple：多倍行距，w:line = 倍数 × 240（Word 里显示「多倍行距 N.NN」）
 * - exact：固定值，w:line 为磅折算的 twip
 * 注意 docx 库的枚举：固定值要写 LineRuleType.EXACT（"exact"），
 * 写成 "exactly" 会被 Word 直接忽略。
 */
function lineSpacing(s) {
  if (s.lineMode === 'exact') {
    return { line: pt2twip(s.lineHeight), lineRule: LineRuleType.EXACT }
  }
  const mult = Number(s.lineMultiple) > 0 ? Number(s.lineMultiple) : 1.67
  return { line: Math.round(mult * 240), lineRule: LineRuleType.AUTO }
}

/**
 * 生成参考文献 .docx
 *
 * 排版对齐「参考文献.docx」样本：
 *   A4 / 上下 25.4mm 左右 31.8mm
 *   正文 宋体 + Times New Roman，五号（10.5pt）
 *   行距 多倍行距 1.67（w:line=401 lineRule=auto）
 *   编号 Word 自动编号 [%1]，左缩进 + 悬挂缩进各 440twip（22pt）
 *
 * @param {object[]} items 文献
 * @param {object} style 排版参数
 * @returns {Promise<Blob>}
 */
export async function buildDocx(items, style = DEFAULT_STYLE) {
  const s = { ...DEFAULT_STYLE, ...style }
  const parts = renderParts(items, s)

  const hang = pt2twip(s.hangingPt)
  const ls = lineSpacing(s)
  const bodySize = Math.round(s.bodySize * 2) // half-points

  /* ---------- 标题「参考文献」 ---------- */
  const titleParagraph = s.showTitle
    ? new Paragraph({
        alignment: s.titleAlign === 'left' ? AlignmentType.LEFT : AlignmentType.CENTER,
        spacing: {
          before: pt2twip(s.titleBefore),
          after: pt2twip(s.titleAfter),
          ...ls,
        },
        children: [
          new TextRun({
            text: '参考文献',
            bold: s.titleBold !== false,
            size: Math.round(s.titleSize * 2),
            font: {
              ascii: 'Times New Roman',
              hAnsi: 'Times New Roman',
              eastAsia: s.titleFont,
            },
          }),
        ],
      })
    : null

  /* ---------- 条目 ---------- */
  const bodyParagraphs = parts.map((p) => {
    const auto = s.autoNumber !== false
    return new Paragraph({
      ...(auto ? { numbering: { reference: NUM_REF, level: 0 } } : {}),
      indent: { left: hang, hanging: hang },
      spacing: {
        before: pt2twip(s.beforeSpace),
        after: pt2twip(s.afterSpace),
        ...ls,
      },
      children: [
        new TextRun({
          text: auto ? p.body : `${p.num} ${p.body}`,
          size: bodySize,
          font: {
            ascii: 'Times New Roman',
            hAnsi: 'Times New Roman',
            eastAsia: s.bodyFont,
          },
        }),
      ],
    })
  })

  /* ---------- 文档 ---------- */
  const children = titleParagraph ? [titleParagraph, ...bodyParagraphs] : bodyParagraphs

  const doc = new Document({
    creator: '引文工坊',
    title: '参考文献',
    numbering: {
      config: [
        {
          reference: NUM_REF,
          levels: [
            {
              level: 0,
              format: 'decimal',
              text: '[%1]',
              alignment: AlignmentType.LEFT,
              style: {
                paragraph: {
                  indent: { left: hang, hanging: hang },
                },
              },
            },
          ],
        },
      ],
    },
    styles: {
      default: {
        document: {
          run: {
            size: bodySize,
            font: {
              ascii: 'Times New Roman',
              hAnsi: 'Times New Roman',
              eastAsia: s.bodyFont,
            },
          },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: mm2twip(210), height: mm2twip(297) },
            margin: {
              top: mm2twip(25.4),
              bottom: mm2twip(25.4),
              left: mm2twip(31.8),
              right: mm2twip(31.8),
            },
          },
        },
        children,
      },
    ],
  })

  return Packer.toBlob(doc)
}

/** 触发浏览器下载 */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** 一键导出 */
export async function exportWord(items, style, filename = '参考文献.docx') {
  const blob = await buildDocx(items, style)
  downloadBlob(blob, filename)
}
