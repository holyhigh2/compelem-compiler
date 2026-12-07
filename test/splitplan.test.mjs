// 文本拆分计划（splitPlan）：编译产物里的切片偏移必须与独立参考语义一致，
// 占位符 token 用三明治形 ⟬ĊN⟭（旧形 ⟬Ċ⟭N 会被尾随字面数字粘连）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { compileFile } from '../dist/index.js'
import { decodeEntities } from '../src/utils/entities.ts'

const PH_OPEN = '⟬Ċ'
const PH_CLOSE = '⟭'
const phOf = (i) => PH_OPEN + i + PH_CLOSE
const trimA = (s) => s.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '')
const PH_RE = new RegExp(`${PH_OPEN}(\\d+)${PH_CLOSE}`, 'g')

/** 独立参考语义：整段 ASCII-trim → 按占位符分段 → 静态段 trim、空段丢弃、占位符为空串 */
function expectedSegs(decodedRaw) {
  const whole = trimA(decodedRaw)
  const segs = []
  let last = 0
  let m
  let count = 0
  PH_RE.lastIndex = 0
  while ((m = PH_RE.exec(whole))) {
    if (m.index > last) {
      const t = trimA(whole.slice(last, m.index))
      if (t) segs.push(t)
    }
    segs.push('')
    last = m.index + m[0].length
    count++
  }
  if (last < whole.length) {
    const t = trimA(whole.slice(last))
    if (t) segs.push(t)
  }
  return { segs, count }
}

function decodeStatic(raw) {
  let out = ''
  let last = 0
  let m
  PH_RE.lastIndex = 0
  while ((m = PH_RE.exec(raw))) {
    out += decodeEntities(raw.slice(last, m.index), false) + phOf(m[1])
    last = m.index + m[0].length
  }
  return out + decodeEntities(raw.slice(last), false)
}

/** 按 plan 对解析后文本切片，产出与 expectedSegs 同形态的段序列 */
function applyPlan(data, entry) {
  if (entry === -1) return ['']
  const out = []
  for (let j = 0; j < entry.length; ) {
    if (entry[j] === -1) {
      out.push('')
      j++
    } else {
      out.push(data.slice(entry[j], entry[j + 1]))
      j += 2
    }
  }
  return out
}

function comp(tpl, props = ['name']) {
  const fields = props.map((p) => `  @prop({ type: String }) ${p} = ''`).join('\n')
  return `import { CompElem, tag, prop, h } from 'compelem'
@tag('x-t')
export class XT extends CompElem {
${fields}
  render() { return h\`${tpl}\` }
}
`
}

function compile(tpl, props) {
  const r = compileFile(comp(tpl, props), 'virtual/xt.ts')
  const errs = r.diagnostics.flatMap((d) => d.conventionErrors)
  if (errs.length) throw new Error('convention errors: ' + JSON.stringify(errs))
  return r.code
}

const glueProps = Array.from({ length: 11 }, (_, i) => 'p' + i)
const glueTpl = '<div>' + glueProps.slice(0, 10).map((p) => '${this.' + p + '}').join('') + '1${this.p10}3</div>'

const HTML_CASES = [
  ['basic', `<div>hello \${this.name} world</div>`],
  ['lead/trail ws', `<div>   a \${this.name} b   </div>`],
  ['single var', `<div>\${this.name}</div>`],
  ['two vars ws-only', `<div>\${this.name}   \${this.other}</div>`, ['name', 'other']],
  ['entities mixed', `<div>&nbsp;hi \${this.name} &amp; bye</div>`],
  ['nbsp boundary', `<div>&nbsp;\${this.name}&nbsp;</div>`],
  ['newlines', `<div>\n  line1 \${this.name}\n  line3\n</div>`],
  ['upper hex entity', `<div>&#X41;&#x42; \${this.name}</div>`],
  ['C1 entity', `<div>&#151; \${this.name}</div>`],
  ['attr entities', `<a href="?a=1&copy=2" title="&copy; 2026">\${this.name}</a>`],
  ['empty static mid', `<div>a\${this.name} \${this.other}b</div>`, ['name', 'other']],
  // 粘连回归：旧形下 1${x}3 拼出 1⟬Ċ⟭03，贪婪 \d+ 取索引 03 → 编译错误/错槽
  ['glue trail digit', `<div>1\${this.name}3</div>`],
  ['glue pure trail', `<div>\${this.name}3</div>`],
  ['adjacent vars', `<div>\${this.name}\${this.other}</div>`, ['name', 'other']],
  ['glue multi-digit', glueTpl, glueProps]
]

for (const [label, tpl, props] of HTML_CASES) {
  test(`splitPlan / html 路径：${label}`, () => {
    const code = compile(tpl, props)
    assert.ok(code.includes('this._ceWalkSplit(f, nodes, splitPlan);'), '缺少三参 walk')

    const m = code.match(/const splitPlan = (\[.*?\]);/s)
    assert.ok(m, '产物里没有 splitPlan（innerHTML 路径未走）')
    const plan = JSON.parse(m[1])

    // 提取模板里的原始文本，并把 ${...} 换成占位符（本批用例均为单文本节点）
    let raw = tpl.startsWith('<a') ? tpl.match(/>([^<]*)</)[1] : tpl.match(/>([^]*)</)[1]
    let vi = 0
    raw = raw.replace(/\$\{[^}]*\}/g, () => phOf(vi++))

    const decoded = decodeStatic(raw)
    const { segs } = expectedSegs(decoded)

    assert.equal(plan.length, 1, JSON.stringify(plan))
    assert.deepEqual(applyPlan(decoded, plan[0]), segs, `plan=${JSON.stringify(plan)}`)

    if (label === 'single var') assert.equal(plan[0], -1, '整段单占位符应走标量 -1')
    if (label === 'basic') assert.ok(code.includes(phOf(0)), '缺少三明治 token')
    if (label === 'nbsp boundary') {
      assert.equal(applyPlan(decoded, plan[0]).filter((s) => s === '\u00A0').length, 2, 'nbsp 段必须保留')
    }
    if (label === 'attr entities') {
      assert.ok(code.includes('?a=1&copy=2') || code.includes('?a=1&amp;copy=2'), '&copy= 应保持字面')
      assert.ok(code.includes('\\u00A9') || code.includes('©'), 'title 里的 &copy; 应解码')
    }
  })
}

test('splitPlan / create 路径回退：pre 与 CR 实体', () => {
  const preCode = compile(`<pre>\n  a \${this.name} b\n</pre>`)
  assert.ok(!preCode.includes('splitPlan'), 'pre 不应走 splitPlan')
  assert.match(preCode, /createTextNode\("  a "\)/)
  assert.ok(preCode.includes('createTextNode(" b\\n")') || /createTextNode\(" b/.test(preCode))

  const crCode = compile(`<div>&#13;\${this.name}</div>`)
  assert.ok(!crCode.includes('splitPlan'), 'CR 实体应回退 create 路径')

  const adjCode = compile(`<div>a\${this.name}<b>x</b>\${this.other}</div>`, ['name', 'other'])
  assert.ok(adjCode.includes('splitPlan'), '不相邻文本仍可走 innerHTML')
})

test('属性值粘连：尾随字面数字留在 token 之外', () => {
  const code = compile(`<div title="\${this.name}3">t</div>`)
  assert.ok(code.includes(phOf(0) + '3'), code.match(/attrTmpl[^,}]*/)?.[0] ?? '')
})
