// 模板守卫与诊断：源码字面/实体构造的占位符前缀必须阻断，
// @mutate 缺类型修饰符报 E-MUTATE-MODIFIER，自定义构造器 prop 出 W-PROP-CUSTOM-CTOR（仅提示）
import assert from 'node:assert/strict'
import test from 'node:test'
import { compileSource } from '@compelem/compiler'

const HEAD = `import { CompElem, tag, prop, h } from "compelem"\n`

function compileOrThrow(code) {
  return compileSource(code, '/virtual/guard.ts', {})
}

function codesOf(res) {
  return (res.diagnostics ?? []).flatMap((d) => d.conventionErrors ?? []).map((e) => e.message.split(':')[0])
}

test('源码里直接写占位符前缀 ⟬Ċ 会被编译期阻断', () => {
  const code =
    HEAD +
    `@tag('x-literal')
export class L extends CompElem {
  @prop({ type: String }) n = ''
  render() { return h\`<div>⟬Ċ⟭<span>\${this.n}</span></div>\` }
}`
  assert.throws(() => compileOrThrow(code), /占位符前缀/)
})

test('HTML 实体解码出占位符前缀（&#x27EC;&#x010A;）也会被阻断', () => {
  const code =
    HEAD +
    `@tag('x-entity')
export class E extends CompElem {
  @prop({ type: String }) n = ''
  render() { return h\`<div>&#x27EC;&#x010A;\${this.n}</div>\` }
}`
  assert.throws(() => compileOrThrow(code), /实体解码产生了模板占位符前缀/)
})

test('裸 @mutate 报 E-MUTATE-MODIFIER', () => {
  const code =
    HEAD +
    `@tag('x-mut')
export class M extends CompElem {
  render() { return h\`<div @mutate="\${() => {}}">x</div>\` }
}`
  const codes = codesOf(compileOrThrow(code))
  assert.ok(codes.includes('E-MUTATE-MODIFIER'), codes.join(','))
})

test('@prop 声明自定义构造器且无 converter 时只提示 W-PROP-CUSTOM-CTOR，不阻断', () => {
  const code =
    HEAD +
    `class MyWidget { constructor(s: string) { this.raw = s } }
@tag('x-ctr')
export class C extends CompElem {
  @prop({ type: MyWidget }) widget: any
  render() { return h\`<div>x</div>\` }
}`
  const res = compileOrThrow(code)
  const errs = (res.diagnostics ?? []).flatMap((d) => d.conventionErrors ?? [])
  const hit = errs.filter((e) => e.message.startsWith('W-PROP-CUSTOM-CTOR'))
  assert.equal(hit.length, 1, errs.map((e) => e.message).join(' | '))
  assert.equal(hit[0].severity, 'warn')
  assert.ok(res.code && res.code.length > 0, '提示不阻断，产物仍生成')
})
