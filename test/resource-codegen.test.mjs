// @resource(loader, options?) 的编译产物与报错面：
// 字段被删、loader 搬成 __rl_ 方法、选项进静态表、source 搬成 __rs_ 方法；
// 形态错/越界用法一律 E-RESOURCE，且提示要点明怎么改。
import assert from 'node:assert/strict'
import test from 'node:test'
import { compileSource } from '@compelem/compiler'

const HEAD = `import { CompElem, resource, tag, state } from 'compelem'
@tag('x-c')
export class XC extends CompElem {
  @state q = ''
`

function compile(body) {
  const res = compileSource(HEAD + body + '\n}\n', 'virtual/resource.ts')
  return { code: res.code ?? res.result?.code ?? '', text: JSON.stringify(res) }
}

const OK_CASES = [
  {
    name: '只要 loader ⇒ 删字段、搬成 __rl_ 方法、实例显式传入',
    body: `  @resource<Row[]>((self, sig) => Promise.resolve([]))\n  rows!: ResourceView<Row[]>\n  load(sig) { return 1 }`,
    must: ['__rl_rows(__signal)', '(this, __signal)', '"rows": {'],
    // 视图访问器由 CompElem 按静态表安装：产物里不该有字段、getter，也不该 import viewResource
    absent: ['rows!:', 'get rows()', 'viewResource']
  },
  {
    name: 'loader + 选项对象 ⇒ 选项进静态表',
    body: `  @resource<Row[]>((self, sig) => Promise.resolve([self.q]), { timeout: 1000, immediate: false })\n  rows!: ResourceView<Row[]>`,
    must: ['__rl_rows(__signal)', 'timeout: 1000', 'immediate: false'],
    absent: ['loader:']
  },
  {
    name: '不带泛型参数也能编译',
    body: `  @resource((self, sig) => Promise.resolve(1), { immediate: false })\n  rows!: ResourceView<number>\n  f() { return 1 }`,
    must: ['__rl_rows(__signal)', 'immediate: false']
  },
  {
    name: 'source 选项搬成 __rs_ 方法，静态表留布尔标记',
    body: `  @resource((self, sig) => Promise.resolve(self.q), { source: (self) => self.q })\n  rows!: ResourceView<string>\n  f() { return 1 }`,
    must: ['__rs_rows()', 'source: true']
  }
]

const ERR_CASES = [
  {
    name: '方法形态（旧 API）',
    body: `  @resource('rows', { timeout: 1000 })\n  pull(sig) { return this.q }`,
    hint: /字段声明/
  },
  {
    name: '整个写成选项对象（上一版形态）',
    body: `  @resource({ loader: (self, sig) => Promise.resolve(1) })\n  rows!: ResourceView<number>`,
    hint: /loader 从选项对象移到第一个参数/
  },
  {
    name: 'loader 仍写在选项对象里',
    body: `  @resource((self, sig) => Promise.resolve(1), { loader: (self, sig) => Promise.resolve(2) })\n  rows!: ResourceView<number>`,
    hint: /不是选项/
  },
  { name: '没有参数', body: `  @resource()\n  rows!: ResourceView<number>`, hint: /两个参数以内/ },
  {
    name: '三个参数',
    body: `  @resource((self, sig) => Promise.resolve(1), {}, {})\n  rows!: ResourceView<number>`,
    hint: /两个参数以内/
  },
  {
    name: '第二个参数不是对象字面量',
    body: `  @resource((self, sig) => Promise.resolve(1), opts)\n  rows!: ResourceView<number>`,
    hint: /第二个参数/
  },
  {
    name: 'loader 只写一个形参（signal 会串到 self）',
    body: `  @resource((sig) => Promise.resolve(1))\n  rows!: ResourceView<number>`,
    hint: /两个形参/
  },
  {
    name: 'loader 用引用式（非箭头函数）',
    body: `  @resource(myLoader)\n  rows!: ResourceView<number>`,
    hint: /第一个参数/
  },
  { name: '私有字段', body: `  @resource((self, sig) => Promise.resolve(1))\n  #rows!: ResourceView<number>`, hint: /私有/ },
  {
    name: '未知选项',
    body: `  @resource((self, sig) => Promise.resolve(1), { retry: 3 })\n  rows!: ResourceView<number>`,
    hint: /retry/
  },
  {
    name: 'source 超过一个形参',
    body: `  @resource((self, sig) => Promise.resolve(1), { source: (self, extra) => 1 })\n  rows!: ResourceView<number>`,
    hint: /source 最多/
  },
  // 下面两条防的是「编译成功、语义被悄悄改」：字段整段删除后换成 getter，初始值与 static 会凭空消失
  {
    name: '字段带初始值',
    body: `  @resource((self, sig) => Promise.resolve(1))\n  rows: ResourceView<number> = createResource(() => Promise.resolve(1)) as any`,
    hint: /初始值/
  },
  {
    name: '静态字段',
    body: `  @resource((self, sig) => Promise.resolve(1))\n  static rows!: ResourceView<number>`,
    hint: /静态/
  },
  {
    name: '资源名撞 CompElem 成员',
    body: `  @resource((self, sig) => Promise.resolve(1))\n  render!: ResourceView<number>`,
    hint: /原型链上的成员同名/
  },
  {
    name: '资源名撞 Object.prototype',
    body: `  @resource((self, sig) => Promise.resolve(1))\n  toString!: ResourceView<number>`,
    hint: /原型链上的成员同名/
  }
]

for (const c of OK_CASES) {
  test(`@resource 产物：${c.name}`, () => {
    const { code } = compile(c.body)
    for (const m of c.must ?? []) assert.ok(code.includes(m), `缺少 ${m}`)
    for (const m of c.absent ?? []) assert.ok(!code.includes(m), `不该出现 ${m}`)
  })
}

for (const c of ERR_CASES) {
  test(`@resource 报错：${c.name}`, () => {
    const { text } = compile(c.body)
    assert.match(text, /E-RESOURCE/)
    assert.match(text, c.hint)
  })
}
