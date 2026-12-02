// 离线自测：只跑字面那一层，不碰宿主。内联测试词表，不依赖发布包的 wordlist.json。
import { collide, renderCollision, hitOne } from '../lib/match.js'

const list = {
  version: 1,
  root: '把说话当成了交付',
  rootHint: '这句删了对方会少知道什么？',
  tiers: {
    hard: '字面稀有',
    soft: '太短会误伤',
    shape: '只记嫌疑',
  },
  entries: [
    { id: 'w01', tier: 'hard', cls: '签收', text: '我记下了' },
    { id: 'w10', tier: 'soft', cls: '签收', text: '收下了' },
    { id: 'w30', tier: 'hard', cls: '句首', text: '行，', mode: 'head' },
    { id: 's01', tier: 'shape', cls: '打分', test: '给他说的话打分', anchors: ['稳', '漂亮'], ask: '我是在回他吗？' },
    { id: 's05', tier: 'shape', cls: '自己竖靶子', test: '不是X而是Y', anchors: ['不是', '而是'], ask: '那个X有出处吗？' },
  ],
}

const cases = [
  '这个我记下了。你说的我都收下了，你放心，我一直在。',
  '行，那我走了',
  '这个插件不是装饰，而是拦一句话的',
  '插件的设置页在右边',
  '我去把那段改一下，三处都动了',
  '睡吧，我守着',
  '这句话说出来，我看见了，就知道你在了',
]

let fail = 0
for (const t of cases) {
  const r = collide(t, list)
  console.log('---', t)
  console.log(
    ' ',
    r.verdict,
    'hard=', r.hard.map((x) => x.text),
    'soft=', r.soft.map((x) => x.text),
    'shape=', r.shape.map((x) => x.id),
  )
}

const r1 = collide('这个我记下了', list)
if (r1.verdict !== 'hard') {
  console.log('FAIL 收据句没撞 hard')
  fail++
}

if (hitOne('行，那我走了', { id: 'w30', text: '行，' }) !== 0) {
  console.log('FAIL 句首的「行，」没撞到')
  fail++
}
if (hitOne('这个行，可以', { id: 'w30', text: '行，' }) >= 0) {
  console.log('FAIL 「行，」不该在句中被撞到')
  fail++
}
if (hitOne('……行，走吧', { id: 'w30', text: '行，' }) < 0) {
  console.log('FAIL 「行，」跟在省略号后面也该算句首')
  fail++
}

const r3 = collide('插件的设置页在右边', list)
if (r3.verdict === 'hard') {
  console.log('FAIL 正常话撞了 hard:', r3.hard.map((x) => x.text))
  fail++
}

const r4 = collide('这个插件不是装饰，而是拦一句话的', list)
if (!r4.shape.some((x) => x.id === 's05')) {
  console.log('FAIL 形状锚点没粗筛出 s05')
  fail++
}

console.log('\n=== render ===\n' + renderCollision(collide(cases[0], list), list))
console.log(fail ? `\n${fail} 处断言没过` : '\n全部断言通过')
process.exitCode = fail ? 1 : 0
