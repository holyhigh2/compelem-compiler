// 保留名与事件函数通道：@resource 字段不能撞 CompElem 成员；
// @click="${this.on}" 是成员（放行），${this.nope} 不是（E-EVENT-FN）
import assert from 'node:assert/strict'
import test from 'node:test'
import { compileSource } from '@compelem/compiler'

const HEAD = `import { CompElem, tag, prop, state, h, resource } from 'compelem'\n`

function codesOf(code) {
  const r = compileSource(code, '/virtual/verify.ts')
  return r.diagnostics.flatMap((d) => d.conventionErrors.map((e) => `${d.className}: ${e.message}`))
}

const resourceCase = (tag, field) =>
  HEAD +
  `@tag('${tag}')
export class A extends CompElem {
  @resource((self, signal) => [], { immediate: false }) ${field}!: any
  render() { return h\`<i></i>\` }
}`

test('@resource 字段撞 CompElem 成员名（on / once / off）报 E-RESOURCE', () => {
  for (const [i, name] of ['on', 'once', 'off'].entries()) {
    const errs = codesOf(resourceCase(`x-r${i}`, name)).filter((e) => e.includes('E-RESOURCE'))
    assert.equal(errs.length, 1, `${name}: ${errs.join(' | ')}`)
  }
})

test('@resource 普通字段名放行', () => {
  const errs = codesOf(resourceCase('x-rows', 'rows'))
  assert.deepEqual(errs, [])
})

test('@click="${this.on}" 不报 E-EVENT-FN，${this.nope} 报', () => {
  const ok =
    HEAD +
    `@tag('x-e')
export class E extends CompElem {
  render() { return h\`<button @click="\${this.on}">x</button>\` }
}`
  const bad =
    HEAD +
    `@tag('x-f')
export class F extends CompElem {
  render() { return h\`<button @click="\${this.nope}">x</button>\` }
}`

  assert.equal(codesOf(ok).filter((e) => e.includes('E-EVENT-FN')).length, 0)
  assert.equal(codesOf(bad).filter((e) => e.includes('E-EVENT-FN')).length, 1)
})
