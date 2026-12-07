/**
 * 模板源码级解析：h`` 模板字面量（strings + 插值）→ 节点树 IR（TNode）。
 *
 * 与运行时正则管线（parseTemplate/convertHTML/createTemplate）的**根本区别**：
 * 本模块解析的是**开发者源码**（见 docs/TEMPLATE-CODEGEN.md §3）——
 * 不做 innerHTML 解析、convertHTML、自动闭合。
 * 相关容错行为在本层均为**编译错误**（静态编译唯一路径）。
 *
 * 静态片段（文本与属性值）里的 HTML 实体（`&nbsp;` 等）在本层解码成真字符：
 * codegen 的 createElement/innerHTML 两条路径都不会像浏览器那样自动解码，必须在编译期做。
 * 真 rawtext 标签（script/style/xmp...）下的文本是真内容，不解码；
 * 插值值由运行时决定，也不解码。
 *
 * 占位符 token 与 compelem `src/constants.ts` 的 PLACEHOLDER_OPEN/CLOSE 一致：
 * 解析时以 `⟬ĊN⟭`（N = Template 序，即源码插值顺序）拼接 quasis，
 * 与运行时 parseTemplate 的编号空间相同 —— 保证 attrTmpl 生成物逐字节可比。
 */

import { decodeEntities } from '../utils/entities'

/** 与 compelem constants.ts PLACEHOLDER_OPEN / PLACEHOLDER_CLOSE 完全一致。 */
export const PLACEHOLDER_OPEN = '⟬Ċ'
export const PLACEHOLDER_CLOSE = '⟭'

/** 占位符 token（三明治形 ⟬ĊN⟭）：收尾 ⟭ 隔断尾随字面数字，杜绝贪婪 \d+ 粘连索引。 */
export function placeholderOf(index: number): string {
  return PLACEHOLDER_OPEN + index + PLACEHOLDER_CLOSE
}

/** 整段恰为单个占位符（纯插值判定）；group1 = 插值序。消费方：template-dom NAME_TOKEN_RE、render-effect 纯 attr 判定。 */
export const PLACEHOLDER_ONLY_RE = new RegExp(`^${PLACEHOLDER_OPEN}(\\d+)${PLACEHOLDER_CLOSE}$`)
/** 首个占位符（含前后文的本段混合模板）；group1 = 插值序。 */
export const PLACEHOLDER_FIRST_RE = new RegExp(`${PLACEHOLDER_OPEN}(\\d+)${PLACEHOLDER_CLOSE}`)
const TOKEN_RE = new RegExp(`${PLACEHOLDER_OPEN}(\\d+)${PLACEHOLDER_CLOSE}`, 'g')

/** HTML void 元素（不需要闭合标签）。 */
export const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
])

export const SVG_NS = 'http://www.w3.org/2000/svg'

/**
 * XML Name 产生式（DOM `setAttribute` 的合法性判据）。
 *
 * createElement 路径对静态属性直接 `setAttribute(name, value)`，名字不是 Name 时
 * **运行时抛 InvalidCharacterError**；innerHTML 路径却由浏览器容忍（`<span 123abc="v">`
 * 照常建树）。若不在此拦下，同一模板换一个结构（如出现 `<table>` 触发回退）就从
 * 「能渲染」变成「组件崩溃」—— 双路径等价是硬前提，只能在编译期统一拒绝。
 */
const NAME_START = ':A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD'
const NAME_CHAR = NAME_START + '\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040'
const XML_NAME_RE = new RegExp(`^[${NAME_START}][${NAME_CHAR}]*$`)

/** 指令前缀（`.prop` / `?bool` / `@event` / `*refAttr`）：校验其后的基名。 */
const DIRECTIVE_PREFIX_RE = /^[.?@*]/

// ---------- IR 数据结构 ----------

export interface TStaticPart { type: 'static'; text: string }
export interface TVarPart { type: 'var'; index: number }
export type TPart = TStaticPart | TVarPart

export interface TAttr {
  /** 源码属性名（保留前缀字符 . ? @ * 与大小写） */
  name: string
  /** 原始值（未解码）；null = 无值属性（如布尔写法） */
  value: string | null
  /** 值按插值拆分 */
  parts: TPart[]
}

export interface TElement {
  type: 'element'
  tag: string
  attrs: TAttr[]
  children: TNode[]
  ns: 'html' | 'svg'
}

export interface TText {
  type: 'text'
  raw: string
  parts: TPart[]
}

export interface TComment {
  type: 'comment'
  text: string
}

export type TNode = TElement | TText | TComment

/** 带源码位置的错误（偏移基于拼接后的 html 串）。 */
export class TemplateParseError extends Error {
  constructor(
    message: string,
    public readonly pos: number,
  ) {
    super(message)
  }
}

// ---------- 拼接与拆分 ----------

/** quasis + 插值 → 源码级 html 串（插值以 ⟬ĊN⟭ 占位）。 */
export function buildTemplateHTML(strings: readonly string[]): string {
  let html = ''
  for (let i = 0; i < strings.length; i++) {
    // 源码字面占位符前缀（含实体解码之外的直接书写）会被运行期 walk 误判为含插值文本，
    // 而纯静态节点不产 plan 条目 ⇒ 错位消费。与 decodeStatic 的解码守卫对称，直接阻断。
    const at = strings[i].indexOf(PLACEHOLDER_OPEN)
    if (at >= 0) {
      throw new TemplateParseError(
        '模板源码含字面占位符前缀（⟬Ċ），请改写为插值或更换字符',
        html.length + at,
      )
    }
    html += strings[i]
    if (i < strings.length - 1) html += placeholderOf(i)
  }
  return html
}

/** 把含占位符的字符串拆成 static/var 片段（每次调用重置 lastIndex，避免 /g 状态泄漏）。 */
export function splitParts(s: string): TPart[] {
  const parts: TPart[] = []
  let last = 0
  TOKEN_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = TOKEN_RE.exec(s))) {
    if (m.index > last) parts.push({ type: 'static', text: s.slice(last, m.index) })
    parts.push({ type: 'var', index: parseInt(m[1]) })
    last = m.index + m[0].length
  }
  if (last < s.length) parts.push({ type: 'static', text: s.slice(last) })
  return parts
}

// ---------- 解析器 ----------

export interface TemplateTree {
  /** 根级节点 */
  root: TNode[]
}

/**
 * 空白即内容的标签（rawtext 系 + `pre`）：这些标签下的空白/换行是**真内容**，
 * 既不能被"纯排版空白"裁剪，也不能在 codegen 里 trim。
 */
export const WS_SENSITIVE_TAGS: ReadonlySet<string> = new Set([
  'script',
  'style',
  'textarea',
  'title',
  'xmp',
  'listing',
  'pre',
])

/**
 * 真 rawtext 标签：内容字面、浏览器**不解码实体**，编译期同样豁免。
 * 注意与 WS_SENSITIVE_TAGS 区分：textarea/title 是 RCDATA、pre/listing 是
 * 普通元素，空白敏感但实体照常解码，不在此集合。
 */
export const ENTITY_RAWTEXT_TAGS: ReadonlySet<string> = new Set([
  'script',
  'style',
  'xmp',
  'noembed',
  'noframes',
])

/**
 * 解析源码级模板串为节点树。
 *
 * 抛出 `TemplateParseError` 表示源码写法不受 codegen 支持（静态编译下不允许回退）。
 */
export function parseTemplateTree(
  html: string,
  varCount: number,
): TemplateTree {
  const root: TNode[] = []
  const stack: OpenTag[] = []
  let inSvg = false
  let i = 0
  const n = html.length

  const err = (msg: string): never => {
    throw new TemplateParseError(msg, i)
  }

  // 静态片段（文本/属性值）的实体解码：只对 static 片段做，var 占位符原样拼回。
  // 解码结果若出现占位符前缀（数字实体可构造 ⟬Ċ），会被误认成插值 → 编译错误。
  const decodeStatic = (raw: string, inAttr: boolean): string => {
    if (raw.indexOf('&') < 0) return raw
    const parts = splitParts(raw)
    if (!parts.some((p) => p.type === 'static' && p.text.indexOf('&') >= 0)) return raw
    return parts
      .map((p) => {
        if (p.type !== 'static') return placeholderOf(p.index)
        const decoded = decodeEntities(p.text, inAttr)
        if (decoded.indexOf(PLACEHOLDER_OPEN) >= 0) {
          err('HTML 实体解码产生了模板占位符前缀（⟬Ċ），请改写实体或改用插值')
        }
        return decoded
      })
      .join('')
  }

  while (i < n) {
    const parent = stack.length ? stack[stack.length - 1].node.children : root

    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i + 4)
      if (end < 0) err('注释未闭合')
      const text = html.slice(i + 4, end)
      TOKEN_RE.lastIndex = 0 // /g 正则：.test() 会从上次残留的 lastIndex 续扫 ⇒ 漏报
      if (TOKEN_RE.test(text)) err('注释内不允许出现模板插值（会被静默丢弃）')
      parent.push({ type: 'comment', text })
      i = end + 3
      continue
    }

    if (html[i] === '<') {
      // 结束标签
      if (html[i + 1] === '/') {
        const m = /^<\/\s*([^\s>]+)\s*>/.exec(html.slice(i))
        if (!m) err('非法的结束标签')
        const lower = m![1].toLowerCase()
        let found = -1
        for (let k = stack.length - 1; k >= 0; k--) {
          if (stack[k].lower === lower) { found = k; break }
        }
        if (found < 0) err(`</${m![1]}> 没有对应的开始标签`)
        if (found !== stack.length - 1) {
          err(`<${stack[stack.length - 1].name}> 未闭合（不支持 HTML 自动闭合，请显式书写结束标签）`)
        }
        const popped = stack.pop()!
        // 闭合后是否仍在 SVG 上下文，取决于**栈里还剩几层** svg：嵌套 svg 的内层
        // 结束后，外层后续子元素仍是 SVG 命名空间。只看 popped 会把它们误判成 HTML。
        if (popped.lower === 'svg') inSvg = stack.some((s) => s.lower === 'svg')
        i += m![0].length
        continue
      }

      // 开始标签
      if (!/[a-zA-Z]/.test(html[i + 1] || '')) err(`'<' 后未跟标签名（如需文本请转义）`)
      const rest = html.slice(i)
      const nameMatch = /^<([^\s/>]+?)(?=[\s/>])/.exec(rest)
      if (!nameMatch) err('非法的标签名')
      const tag = nameMatch![1]
      const lower = tag.toLowerCase()
      // <svg> 自身也是 SVG 命名空间（对齐 innerHTML 语义）
      const el: TElement = {
        type: 'element',
        tag,
        attrs: [],
        children: [],
        ns: inSvg || lower === 'svg' ? 'svg' : 'html',
      }
      parent.push(el)

      // 属性区
      let j = i + 1 + tag.length
      let selfClosing = false
      while (j < n) {
        while (j < n && /\s/.test(html[j])) j++
        if (j >= n) err(`标签 <${tag}> 未闭合`)
        if (html[j] === '>') { j++; break }
        if (html[j] === '/' && html[j + 1] === '>') { selfClosing = true; j += 2; break }
        let nameStart = j
        while (j < n && !/[\s=/>]/.test(html[j])) j++
        if (j === nameStart) err(`标签 <${tag}> 的属性区非法（位置 ${j}）`)
        const attrName = html.slice(nameStart, j)
        let attrValue: string | null = null
        let k = j
        while (k < n && /\s/.test(html[k])) k++
        if (html[k] === '=') {
          k++
          while (k < n && /\s/.test(html[k])) k++
          const q = html[k]
          if (q === '"' || q === '\'') {
            const endQ = html.indexOf(q, k + 1)
            if (endQ < 0) err(`属性 ${attrName} 的引号未闭合`)
            attrValue = html.slice(k + 1, endQ)
            j = endQ + 1
          } else {
            const vStart = k
            while (k < n && !/[\s>]/.test(html[k])) k++
            attrValue = html.slice(vStart, k)
            j = k
          }
        }
        // 属性值与文本同口径解码（浏览器对属性值也解码实体，含 rawtext 标签的属性）；
        // inAttr 规则：无分号命名实体后随 `=` 时不解码（URL 查询串 `&copy=2` 不误伤）
        if (attrValue != null) attrValue = decodeStatic(attrValue, true)
        el.attrs.push({ name: attrName, value: attrValue, parts: attrValue == null ? [] : splitParts(attrValue) })
      }
      i = j

      // 属性区约束（静态编译硬约束）
      for (const a of el.attrs) {
        const nameParts = splitParts(a.name)
        const nameVars = nameParts.filter((p): p is TVarPart => p.type === 'var')
        if (nameVars.length > 1 || (nameVars.length === 1 && a.name !== placeholderOf(nameVars[0].index))) {
          err(`属性名 ${a.name} 只允许整体为一个插值（标签位指令写法），不允许部分插值`)
        }
        const valVars = a.parts.filter((p): p is TVarPart => p.type === 'var').length
        if (valVars > 1) err(`属性 ${a.name} 的值最多允许一个插值（对齐 EXP_ATTR_CHECK）`)
        // 静态属性名必须满足 XML Name：createElement 路径的 setAttribute 会抛
        // InvalidCharacterError（innerHTML 路径却能建树），只能在编译期统一拦。
        // 名字整体是占位符（标签位指令）时不校验 —— 那是指令不是属性。
        if (!nameVars.length) {
          const base = a.name.replace(DIRECTIVE_PREFIX_RE, '')
          if (!base || !XML_NAME_RE.test(base)) {
            err(
              `属性名 ${a.name} 不是合法的 XML 属性名：` +
              `createElement 路径的 setAttribute 会在运行时抛 InvalidCharacterError，` +
              `请改用合法名字（字母/下划线/冒号开头，仅含字母、数字、- . : _）`,
            )
          }
        }
      }

      if (lower === 'svg' && !selfClosing) inSvg = true
      if (lower === 'foreignobject') err('foreignObject 暂不支持（v1）')
      // MathML 整棵树都不支持：模板树只建模 html/svg 两个命名空间，innerHTML 路径由
      // 浏览器按 MathML 解析、createElement 路径却 createElement("math") 建出 HTML
      // 未知元素 —— 两条路径产出的 DOM 不同（公式能渲染 vs 渲染不出来）。宁可编译期拒绝，
      // 也不能按结构（是否出现 table 等）静默改变语义。
      if (lower === 'math') err('MathML（<math>）暂不支持（v1）：innerHTML 与 createElement 路径的命名空间不一致')

      if (!selfClosing && !VOID_TAGS.has(lower)) {
        stack.push({ name: tag, lower, node: el })
      }
      continue
    }

    // 文本节点：到下一个 '<' 为止（含纯空白 —— 分裂/裁剪在 codegen 层做）
    let end = html.indexOf('<', i)
    if (end < 0) end = n
    let raw = html.slice(i, end)
    // 静态文本里的 HTML 实体在编译期解码：codegen 两条路径都不会自动解码。
    // 真 rawtext 标签（script/style/xmp...）的内容是真内容，保持字面。
    const parentLower = stack.length ? stack[stack.length - 1].lower : null
    if (!parentLower || !ENTITY_RAWTEXT_TAGS.has(parentLower)) {
      raw = decodeStatic(raw, false)
    }
    parent.push({ type: 'text', raw, parts: splitParts(raw) })
    i = end
  }

  if (stack.length) {
    err(`<${stack[stack.length - 1].name}> 未闭合（不支持 HTML 自动闭合，请显式书写结束标签）`)
  }

  // 插值槽完整性：每个 varIndex 必须在树里恰好出现一次
  const seen = new Set<number>()
  const visit = (nodes: TNode[]) => {
    for (const nd of nodes) {
      if (nd.type === 'text') {
        for (const p of nd.parts) if (p.type === 'var') seen.add(p.index)
      } else if (nd.type === 'element') {
        for (const a of nd.attrs) {
          for (const p of a.parts) if (p.type === 'var') seen.add(p.index)
          for (const p of splitParts(a.name)) if (p.type === 'var') seen.add(p.index)
        }
        visit(nd.children)
      }
    }
  }
  visit(root)
  for (let v = 0; v < varCount; v++) {
    if (!seen.has(v)) err(`插值槽 ${v} 未在模板结构中出现`)
  }
  if (seen.size !== varCount) err('模板中出现未知编号的插值槽')

  // SVG 集成点（<desc> / <title>）：浏览器把它们的内容按 **HTML** 解析，本层的
  // ns 模型却给整棵 svg 子树标 'svg' → createElement 路径会建出 SVG 命名空间的
  // <div> 等元素（渲染/样式与 innerHTML 路径不同）。纯文本（最常见用法）不受影响，
  // 只在出现元素子级时拒绝。
  const scanIntegrationPoints = (nodes: TNode[]): void => {
    for (const nd of nodes) {
      if (nd.type !== 'element') continue
      const lower = nd.tag.toLowerCase()
      if (nd.ns === 'svg' && (lower === 'desc' || lower === 'title')) {
        if (nd.children.some((c) => c.type === 'element')) {
          err(`<svg><${lower}> 内的元素子级暂不支持（v1）：浏览器按 HTML 解析，编译期只能按 SVG 命名空间创建`)
        }
      }
      scanIntegrationPoints(nd.children)
    }
  }
  scanIntegrationPoints(root)

  // 编译期剔除「仅排版用的空白文本」节点：源码换行/缩进会解析出不带占位符的
  // 纯空白 Text，它们在 innerHTML 路径里会变成空 Text 节点，白占 nodes[] 名额与
  // clone/effect 开销。判据：`raw` 全是空白（只含空格/Tab/换行）⇒ 纯排版空白。
  const RAWTEXT = WS_SENSITIVE_TAGS
  const prune = (nodes: TNode[], parentTag: string | null): TNode[] => {
    if (parentTag !== null && RAWTEXT.has(parentTag)) return nodes
    const kept: TNode[] = []
    for (let i = 0; i < nodes.length; i++) {
      const nd = nodes[i]
      if (nd.type === 'element') { nd.children = prune(nd.children, nd.tag.toLowerCase()) }
      if (nd.type !== 'text') { kept.push(nd); continue }
      // 纯空白（仅空格/Tab/换行且有非空内容的空白为分界）全部剔除——
      // 用户要求：</b> <span> 间的 " " 这种排版空白不留在 nodes[] 中。
      // 注意：两个内联元素间若依赖该空格做视觉分隔，需改在外层用 CSS gap/markup 表达。
      if (/^[ \t\r\n]+$/.test(nd.raw)) continue
      kept.push(nd)
    }
    return kept
  }
  const pruned = prune(root, null)
  return { root: pruned }
}

/**
 * 清除出现在**属性名/属性值**里的静态 HTML 常量折叠标记。
 *
 * `staticHtmlFragmentOf` 只看表达式形态，不知道它落在文本位还是属性位；
 * 而折叠（inlineStaticFragments）只处理文本节点。属性位若保留 fragment 标记，
 * build-vars 会跳过该 varIndex，但 emitAttr 仍会为它创建 up ⇒ 内部不变量错位。
 * 属性位保留普通指令语义（TAG 位的 html 是合法用法；属性值位由 codegen 报错）。
 */
export function clearAttrFragments(
  nodes: TNode[],
  vars: ReadonlyArray<{ fragment?: string }>,
): void {
  const clear = (idx: number) => {
    if (vars[idx]) vars[idx].fragment = undefined
  }
  const walk = (list: TNode[]) => {
    for (const nd of list) {
      if (nd.type !== 'element') continue
      for (const a of nd.attrs) {
        for (const p of a.parts) if (p.type === 'var') clear(p.index)
        for (const p of splitParts(a.name)) if (p.type === 'var') clear(p.index)
      }
      walk(nd.children)
    }
  }
  walk(nodes)
}

interface OpenTag {
  name: string
  lower: string
  node: TElement
}
