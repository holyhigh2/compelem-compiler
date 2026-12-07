/**
 * 「非箭头函数内使用 `this`」的编译期检测。
 *
 * 模板插值与 render() prelude 的 `this` 会被**文本改写**成组件实例
 * （buildVars 改写为 `__comp`，effect 工厂改写为 `rc`）。这个改写只对
 * **词法 this**（箭头函数）成立：`function () { return this.x }` 里的 this 属于
 * 该函数自身（调用方决定，如 `Array#map` 的 thisArg），对象方法 / 类成员里的
 * this 属于该类实例 —— 一律改写成 rc 会**静默改变语义**（无报错、值错）。
 *
 * 典型事故：
 *   `\${this.items.map(function (x) { return this.prefix + x }, this.cfg)}`
 *   回调里的 this 本应是 this.cfg，改写后恒读组件自身 → 输出恒为组件前缀。
 *
 * 改写在文本层无法感知函数边界，故在 AST 层设门禁：命中即**编译期报错**
 * （与项目「编译期拦、不产出静默坏产物」一致），提示改用箭头函数。
 * 名字以 this 为前缀的普通函数（`function () { this.x }`）同样命中 —— 保守拒绝，
 * 因为无法判断用户是否依赖 thisArg / bind。
 */
import { parseUncached } from './ast'

/**
 * 拥有**自身 this 绑定**的节点：其整棵子树里的 this 都不属于组件实例。
 * 箭头函数不在表内（this 词法继承 → 改写正确）。estree 形态（babel estree 插件）
 * 与 babel 原生形态的类成员类型都列出，两种 AST 都能走到。
 */
const PLAIN_THIS_SCOPE: ReadonlySet<string> = new Set([
  'FunctionExpression',
  'FunctionDeclaration',
  'MethodDefinition',
  'ClassMethod',
  'ClassPrivateMethod',
  'ClassProperty',
  'ClassPrivateProperty',
  'ClassAccessorProperty',
  'StaticBlock',
])

/** 子树里是否有任何 ThisExpression（不再区分函数边界：已确认 this 归属函数自身）。 */
function containsThisDeep(node: any): boolean {
  if (!node || typeof node.type !== 'string') return false
  if (node.type === 'ThisExpression') return true
  for (const k of Object.keys(node)) {
    if (k === 'type' || k === 'start' || k === 'end' || k === 'loc' || k === 'parent') continue
    const v = (node as any)[k]
    if (Array.isArray(v)) {
      for (const c of v) if (containsThisDeep(c)) return true
    } else if (v && typeof v === 'object' && typeof v.type === 'string') {
      if (containsThisDeep(v)) return true
    }
  }
  return false
}

/**
 * 表达式/语句子树里是否存在「归属非箭头函数的 this」。
 * 命中 → 该表达式不能被 this→rc 改写安全内联。
 */
export function containsPlainFunctionThis(node: any): boolean {
  if (!node || typeof node.type !== 'string') return false
  if (PLAIN_THIS_SCOPE.has(node.type)) return containsThisDeep(node)
  for (const k of Object.keys(node)) {
    if (k === 'type' || k === 'start' || k === 'end' || k === 'loc' || k === 'parent') continue
    const v = (node as any)[k]
    if (Array.isArray(v)) {
      for (const c of v) if (containsPlainFunctionThis(c)) return true
    } else if (v && typeof v === 'object' && typeof v.type === 'string') {
      if (containsPlainFunctionThis(v)) return true
    }
  }
  return false
}

/**
 * 文本形态（表达式）：只有同时出现 `this` 与「块/箭头」语法才需要解析
 * （`function` / 对象方法 / 类成员都必须有花括号，箭头必须有 `=>`；`this.x`、
 * `f(this)`、`.bind(this)` 这类不可能是函数自身的 this）。
 * 绝大多数插值直接返回 false，不付 parse 成本；解析失败也返回 false
 * （交给其它门禁，避免在语法错误上叠加误导信息）。
 */
export function expressionHasPlainFunctionThis(src: string): boolean {
  if (!src.includes('this') || !/[{}]|=>/.test(src)) return false
  const expr = parseWrapper(src, false)
  return expr ? containsPlainFunctionThis(expr) : false
}

/** 文本形态（语句序列，如 render() prelude）。 */
export function statementsHavePlainFunctionThis(src: string): boolean {
  if (!src.includes('this') || !/[{}]|=>/.test(src)) return false
  const fn = parseWrapper(src, true)
  if (!fn) return false
  for (const st of fn.body?.body ?? []) if (containsPlainFunctionThis(st)) return true
  return false
}

/**
 * 用无参空环境函数包一层后解析（与 build-vars 的自由标识符 wrapper 同构）。
 * 表达式模式返回 return 的参数节点；语句模式返回 wrapper 函数节点。
 */
function parseWrapper(src: string, statements: boolean): any | null {
  try {
    const code = statements
      ? `(function(){\n${src}\n})`
      : `(function(){ return (\n${src}\n); })`
    const ast = parseUncached(code)
    const fn = ast.program?.body?.[0]?.expression
    if (!fn || fn.type !== 'FunctionExpression') return null
    if (statements) return fn
    return fn.body?.body?.[0]?.argument ?? null
  } catch {
    return null
  }
}
