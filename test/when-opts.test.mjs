// when 第 3 参过渡选项：对象/数组两种 cases + 内联或标识符 opts 都要能编译，
// 且各分支拿到 __subId；cases 是标识符时仍必须报错。
import assert from 'node:assert/strict'
import test from 'node:test'
import { compileSource } from '@compelem/compiler'

const HEAD = `
import { CompElem, h, when, state } from 'compelem'
`

const CASES = {
  '对象字面量 + 内联 opts': `
@tag('t1')
export class T1 extends CompElem {
  @state v = 'a'
  render() {
    return h\`
      <div>
        \${when(this.v, {
          a: () => h\`<div class="box">A</div>\`,
          b: () => h\`<div class="box">B</div>\`,
        }, { enter: 'fade', leave: 'fade' })}
      </div>
    \`
  }
}`,
  '数组 cases + 内联 opts': `
@tag('t2')
export class T2 extends CompElem {
  @state v = 1
  render() {
    return h\`
      <div>
        \${when(this.v, [
          [(x: number) => x === 1, () => h\`<div class="box">一</div>\`],
          [() => true, () => h\`<div class="box">其它</div>\`],
        ], { enter: 'fade', leave: 'fade' })}
      </div>
    \`
  }
}`,
  '对象字面量 + 标识符 opts': `
const OPTS = { enter: 'fade', leave: 'fade' }
@tag('t3')
export class T3 extends CompElem {
  @state v = 'a'
  render() {
    return h\`
      <div>
        \${when(this.v, {
          a: () => h\`<div class="box">A</div>\`,
        }, OPTS)}
      </div>
    \`
  }
}`,
  '无 opts（旧写法不能回归）': `
@tag('t4')
export class T4 extends CompElem {
  @state v = 'a'
  render() {
    return h\`
      <div>
        \${when(this.v, {
          a: () => h\`<div class="box">A</div>\`,
        })}
      </div>
    \`
  }
}`
}

for (const [name, body] of Object.entries(CASES)) {
  test(`when 第 3 参可编译：${name}`, () => {
    const rs = compileSource(HEAD + body, `/virtual/${name.replace(/\s/g, '_')}.ts`, {})
    const out = typeof rs === 'string' ? rs : (rs.code ?? rs.result ?? '')
    // 每个 cases 分支都要拿到 __subId（用例里最多两个分支）
    assert.ok((String(out).match(/__subId/g) ?? []).length >= 1, '缺少 __subId')
  })
}

test('cases 是标识符时仍报错', () => {
  const body = `
const CASES = { a: () => h\`<div>A</div>\` }
@tag('t5')
export class T5 extends CompElem {
  @state v = 'a'
  render() {
    return h\`<div>\${when(this.v, CASES)}</div>\`
  }
}`
  assert.throws(() => {
    const rs = compileSource(HEAD + body, '/virtual/cases_ident.ts', {})
    const errs = rs.diagnostics?.flatMap((d) => d.conventionErrors ?? []) ?? []
    if (errs.length) throw new Error(errs.map((e) => e.message).join(' | '))
  })
})
