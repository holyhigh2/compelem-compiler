// 2026-12 审计修复的回归测试（AUDIT.md #1–#6）：
// helper 别名漏网点、非箭头函数 this、MathML/属性名/实体表边界。
import assert from 'node:assert/strict'
import test from 'node:test'
import { compileSource } from '@compelem/compiler'

const HEAD = `import { CompElem, tag, h } from 'compelem'\n`

const compile = (code, file = '/virtual/audit.ts') => compileSource(code, file, {})

function compileError(code) {
  try {
    compile(code)
  } catch (e) {
    return e
  }
  assert.fail('应当编译失败但没有抛错')
}

test('#1 模块内同名 signal 绑定：构造体改用 __ce_signal 而非裸名', () => {
  const r = compile(`
import { CompElem, tag, prop } from 'compelem'
import { signal } from '@preact/signals'
export const s = signal(0)
@tag('x-a1')
class A1 extends CompElem {
  @prop count = 1
  render() { return null }
}
`)
  assert.match(r.code, /this\.__s\.count = __ce_signal\(1\)/)
  assert.doesNotMatch(r.code, /this\.__s\.count = signal\(/)
  assert.match(r.code, /signal as __ce_signal/)
})

test('#2 模块内同名 debounce 绑定：@debounced 走 __ce_debounce', () => {
  const r = compile(`
import { CompElem, tag, debounced } from 'compelem'
import { debounce } from 'lodash-es'
export const d = debounce
@tag('x-a2')
class A2 extends CompElem {
  @debounced(50) onSearch() {}
  render() { return null }
}
`)
  assert.match(r.code, /this\.onSearch = __ce_debounce\(/)
  assert.match(r.code, /debounce as __ce_debounce/)
  assert.doesNotMatch(r.code, /this\.onSearch = debounce\(/)
})

test('#1 无同名绑定时不引入多余别名（产物零 diff）', () => {
  const r = compile(
    `import { CompElem, tag, prop } from 'compelem'
@tag('x-a3')
class A3 extends CompElem {
  @prop count = 1
  render() { return null }
}
`,
  )
  assert.match(r.code, /this\.__s\.count = signal\(1\)/)
  assert.doesNotMatch(r.code, /__ce_signal/)
})

test('#3 map(function () { this.x }, thisArg) 在编译期阻断', () => {
  const err = compileError(`
import { CompElem, tag, state, h } from 'compelem'
@tag('x-a4')
class A4 extends CompElem {
  @state items = [1]
  @state prefix = 'p'
  @state cfg = { prefix: 'c' }
  render() {
    return h\`<div>\${this.items.map(function (x) { return this.prefix + x }, this.cfg)}</div>\`
  }
}
`)
  assert.match(err.message, /非箭头函数/)
})

test('#3 对象方法简写里的 this 在编译期阻断', () => {
  const err = compileError(
    HEAD + `@tag('x-a5')
class A5 extends CompElem {
  render() { return h\`<div>\${({ m() { return this.x } }).m()}</div>\` }
}
`,
  )
  assert.match(err.message, /非箭头函数/)
})

test('#3 render() prelude 里普通函数的 this 在编译期阻断', () => {
  const err = compileError(
    HEAD + `@tag('x-a6')
class A6 extends CompElem {
  render() {
    const pick = function () { return this.value }
    return h\`<div>\${pick()}</div>\`
  }
}
`,
  )
  assert.match(err.message, /非箭头函数/)
})

test('#3 箭头函数 this 仍改写为 rc（不误伤）', () => {
  const r = compile(`
import { CompElem, tag, state, h } from 'compelem'
@tag('x-a7')
class A7 extends CompElem {
  @state items = [1]
  @state prefix = 'p'
  render() { return h\`<div>\${this.items.map((x) => this.prefix + x)}</div>\` }
}
`)
  assert.match(r.code, /rc\.items\.map\(\(x\) => rc\.prefix \+ x\)/)
})

test('#3 普通函数但函数体不用 this：不误伤（map(function(x){...}) 仍可编译）', () => {
  const r = compile(`
import { CompElem, tag, state, h } from 'compelem'
@tag('x-a7b')
class A7b extends CompElem {
  @state items = [1, 2]
  render() { return h\`<div>\${this.items.map(function (x) { return x * 2 }).join(',')}</div>\` }
}
`)
  assert.match(r.code, /\.map\(function \(x\) \{ return x \* 2 \}\)/)
})

test('#3 prelude 里的普通函数（函数体不用 this）不误伤', () => {
  const r = compile(`
import { CompElem, tag, state, h } from 'compelem'
@tag('x-a7c')
class A7c extends CompElem {
  @state n = 1
  render() {
    const double = function (v) { return v * 2 }
    return h\`<div>\${double(this.n)}</div>\`
  }
}
`)
  assert.ok(r.code.length > 0)
})

test('#3 嵌套子模板里的普通函数 this 同样阻断', () => {
  const err = compileError(`
import { CompElem, tag, state, h, each } from 'compelem'
@tag('x-a7d')
class A7d extends CompElem {
  @state rows = [[1]]
  render() {
    return h\`<div>\${each(this.rows, (row) => h\`<i>\${row.map(function (c) { return this.k + c })}</i>\`)}</div>\`
  }
}
`)
  assert.match(err.message, /非箭头函数/)
})

test('#4 <math> 编译期拒绝（双路径命名空间不一致）', () => {
  const err = compileError(
    HEAD + `@tag('x-a8')
class A8 extends CompElem {
  render() { return h\`<div><math><mi>x</mi></math></div>\` }
}
`,
  )
  assert.match(err.message, /MathML/)
})

test('#4 <svg><title> 纯文本仍可用', () => {
  const r = compile(
    HEAD + `@tag('x-a9')
class A9 extends CompElem {
  render() { return h\`<svg><title>图标</title><circle r="4"></circle></svg>\` }
}
`,
  )
  assert.ok(r.code.length > 0)
})

test('#4 <svg><desc> 含元素子级编译期拒绝', () => {
  const err = compileError(
    HEAD + `@tag('x-b1')
class B1 extends CompElem {
  render() { return h\`<svg><desc><div>x</div></desc></svg>\` }
}
`,
  )
  assert.match(err.message, /desc/)
})

test('#5 非法 XML 属性名（123abc）编译期拒绝', () => {
  const err = compileError(
    HEAD + `@tag('x-b2')
class B2 extends CompElem {
  render() { return h\`<div><table><tr><td>ok</td></tr></table><span 123abc="v">x</span></div>\` }
}
`,
  )
  assert.match(err.message, /XML 属性名/)
})

test('#5 合法属性名（data-/aria-/xlink:/@event/驼峰）不受影响', () => {
  const r = compile(
    HEAD + `@tag('x-b3')
class B3 extends CompElem {
  render() {
    return h\`<div data-x="1" aria-label="l" headerHeight="2" @click.stop="\${() => {}}">
      <svg><use xlink:href="#i"></use></svg>
    </div>\`
  }
}
`,
  )
  assert.ok(r.code.length > 0)
})

test('#6 &lsim; 解码为 ≲，臆造实体 &iss; 保持字面', () => {
  const r = compile(
    HEAD + `@tag('x-b4')
class B4 extends CompElem {
  render() { return h\`<div>&lsim;&iss;</div>\` }
}
`,
  )
  assert.ok(r.code.includes('\u2272'), '缺少 ≲')
  assert.ok(r.code.includes('&amp;iss;'), '&iss; 未被保留为字面')
})

test('#6 非 legacy 实体省略分号不解码；legacy（&nbsp/&amp）仍可省', () => {
  const r = compile(
    HEAD + `@tag('x-b5')
class B5 extends CompElem {
  render() { return h\`<div>R&amp;D&amp;alpha a&nbsp;b</div>\` }
}
`,
  )
  assert.ok(r.code.includes('&amp;alpha'), '&alpha 被误解码')
  assert.ok(r.code.includes('\u00A0'), '&nbsp 未解码')
  assert.ok(r.code.includes('R&amp;D'), '&amp 未解码')
})
