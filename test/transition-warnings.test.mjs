// 过渡相关约定检查：W-TRANSITION-OPT（拼错/未知键）、W-TRANSITION-SPEC（值类型不合适）
// 每个用例的 snippet 是完整模板片段，原样插进生成代码的 h 模板里。
import assert from 'node:assert/strict'
import test from 'node:test'
import { compileSource } from '@compelem/compiler'

const HEAD = `import { CompElem, h, ifTrue, ifElse, when, forEach, show, state, tag } from 'compelem'
`

const CASES = [
  {
    label: '合法：三个键齐全',
    snippet: '${ifTrue(this.a, () => h`<div class="box">a</div>`, { enter: \'fade\', leave: \'fade\', move: { duration: 200 } })}',
    expect: []
  },
  {
    label: '拼错键 entr',
    snippet: '${ifTrue(this.a, () => h`<div class="box">a</div>`, { entr: \'fade\' })}',
    expect: ['W-TRANSITION-OPT']
  },
  {
    label: '值为 null（关闭）',
    snippet: '${ifTrue(this.a, () => h`<div class="box">a</div>`, { enter: null, leave: \'fade\' })}',
    expect: []
  },
  {
    label: '值为数字字面量',
    snippet: '${ifTrue(this.a, () => h`<div class="box">a</div>`, { leave: 123 })}',
    expect: ['W-TRANSITION-SPEC']
  },
  {
    label: '值为数组',
    snippet: '${ifTrue(this.a, () => h`<div class="box">a</div>`, { enter: [\'fade\'] })}',
    expect: ['W-TRANSITION-SPEC']
  },
  {
    label: '值为外部变量（放行）',
    snippet: '${ifTrue(this.a, () => h`<div class="box">a</div>`, { enter: this.spec })}',
    expect: []
  },
  {
    label: '展开元素（整体放行）',
    snippet: '${ifTrue(this.a, () => h`<div class="box">a</div>`, { ...this.opts, entr: \'fade\' })}',
    expect: []
  },
  {
    label: 'ifElse 尾参',
    snippet: '${ifElse(this.a, () => h`<i>a</i>`, () => h`<i>b</i>`, { leave: \'fade\', entr: 1 })}',
    expect: ['W-TRANSITION-OPT']
  },
  {
    label: 'when 的 cases 对象不受影响',
    snippet: '${when(this.v, { a: () => h`<i>a</i>`, b: () => h`<i>b</i>` }, { enter: \'fade\' })}',
    expect: []
  },
  {
    label: 'forEach 尾参（对象形式）',
    snippet: '${forEach(this.list, (it) => it.id, () => h`<i>x</i>`, { move: { duration: 200 } })}',
    expect: []
  },
  {
    label: 'forEach move 写成数字（运行期被整体忽略）',
    snippet: '${forEach(this.list, (it) => it.id, () => h`<i>x</i>`, { move: 200 })}',
    expect: ['W-TRANSITION-SPEC']
  },
  {
    label: 'show 合法',
    snippet: '<div class="x" ${show(this.a, { transition: \'fade\' })}>t</div>',
    expect: []
  },
  {
    label: 'show 拼错键',
    snippet: '<div class="x" ${show(this.a, { transiton: \'fade\' })}>t</div>',
    expect: ['W-TRANSITION-OPT']
  },
  {
    label: 'show 第三参',
    snippet: '<div class="x" ${show(this.a, undefined, { transition: 1 })}>t</div>',
    expect: ['W-TRANSITION-SPEC']
  }
]

function codesOf(snippet) {
  const code = `${HEAD}
@tag('probe-comp')
export class ProbeComp extends CompElem {
  @state a = true
  @state v = 'a'
  @state list: any[] = []
  readonly spec = 'fade'
  readonly opts: any = { enter: 'fade' }

  render() {
    return h\`
      <div class="wrap">
        ${snippet}
      </div>
    \`
  }
}
`
  const res = compileSource(code, 'probe.ts', { verbose: false })
  const msgs = []
  for (const d of res.diagnostics ?? []) {
    for (const e of d.conventionErrors ?? []) msgs.push(e.message)
  }
  return { codes: msgs.map((m) => m.split(':')[0]).sort(), msgs }
}

for (const c of CASES) {
  test(`过渡选项约定：${c.label}`, () => {
    const { codes, msgs } = codesOf(c.snippet)
    assert.deepEqual(codes, [...c.expect].sort(), msgs.join(' | '))
  })
}
