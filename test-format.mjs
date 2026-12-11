import { formatReference, renderPlainText } from './src/lib/format.js'
import { SAMPLE_ITEMS } from './src/data/sample.js'
import { parseCitations } from './src/lib/parse.js'

console.log('===== GB/T 7714 输出 =====')
for (const it of SAMPLE_ITEMS.slice(0, 8)) {
  console.log(formatReference(it))
}

console.log('\n===== 全角标点模式 =====')
console.log(formatReference(SAMPLE_ITEMS[0], { punct: 'full' }))

console.log('\n===== 带 DOI =====')
console.log(formatReference(SAMPLE_ITEMS[0], { addDoi: true }))

console.log('\n===== 复制用纯文本 =====')
console.log(renderPlainText(SAMPLE_ITEMS.slice(0, 3)))

console.log('\n===== 解析知网导出文本 =====')
const raw = `[1]张钹,朱军,苏航.迈向第三代人工智能[J].中国科学:信息科学,2020,50(09):1281-1302.
[2]周志华.机器学习[M].北京:清华大学出版社,2016.
[3]周飞燕,金林鹏,董军.卷积神经网络研究综述[J].计算机学报,2017,40(06):1229-1251.
[4]王飞跃.平行系统方法与复杂系统的管理和控制[J].控制与决策,2004,19(05):485-489.
[5]刘知远,孙茂松,林衍凯,等.知识表示学习研究进展[J].计算机研究与发展,2016,53(02):247-261.`
const { items, failed } = parseCitations(raw)
for (const it of items) {
  console.log(`[${it.type}] ${it.title} | ${it.authors.join(',')} | ${it.journal || it.publisher} | ${it.year} | ${it.volume || '-'}(${it.issue || '-'}) | ${it.pages || '-'}`)
}
console.log('未识别行数:', failed.length)
