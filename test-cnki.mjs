/* ==========================================================
 * 知网适配器 · 纯逻辑离线测试
 *
 * 只测不依赖网络的函数（期号解析），用来确认「解析不出来就留空」
 * 这条规则没有被破坏。跑法：
 *   node test-cnki.mjs
 * ========================================================== */

import { issueOfFilename } from './src/lib/cnki.js'

let pass = 0
let fail = 0

function eq(name, got, want) {
  if (got === want) {
    pass += 1
    console.log(`  ✓ ${name}  →  ${JSON.stringify(got)}`)
  } else {
    fail += 1
    console.log(`  ✗ ${name}  期望 ${JSON.stringify(want)}，实际 ${JSON.stringify(got)}`)
  }
}

console.log('\n[期号解析] 已实测过的真实样本')
// 2026 年《安徽化工》第 23 期，序号 029
eq('ANHE202623029 / 2026', issueOfFilename('ANHE202623029', '2026'), '23')
// 《自动化学报》2016 年第 4 期，《区块链技术发展现状与展望》
eq('MOTO201604001 / 2016', issueOfFilename('MOTO201604001', '2016'), '04')
// 2026 年《财会通讯》第 22 期
eq('CKYK202622011 / 2026', issueOfFilename('CKYK202622011', '2026'), '22')

console.log('\n[期号解析] 学位论文文件名（不该有期号）')
eq('1018131061.nh / 2020', issueOfFilename('1018131061.nh', '2020'), '')
eq('1020456789.cd / 2021', issueOfFilename('1020456789.cd', '2021'), '')

console.log('\n[期号解析] 解析不出来时必须留空，不许猜')
eq('缺文件名', issueOfFilename('', '2026'), '')
eq('缺年份', issueOfFilename('ANHE202623029', ''), '')
eq('年份不在文件名里', issueOfFilename('ANHE202623029', '2024'), '')
eq('尾部是序号但长度不对（2 位）', issueOfFilename('ANHE202699', '2026'), '')
eq('尾部长度 7 位（歧义，不猜）', issueOfFilename('ANHE20261234567', '2026'), '')
eq('期号超过 60（明显不是期）', issueOfFilename('ANHE202699001', '2026'), '')

console.log('\n[期号解析] 合期 Z1（知网确有，但本项目未实测样本）')
eq('XXXX2026Z1035 / 2026', issueOfFilename('XXXX2026Z1035', '2026'), 'Z1')

console.log(`\n结果：${pass} 通过，${fail} 失败\n`)
process.exit(fail ? 1 : 0)
