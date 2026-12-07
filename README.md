# @compelem/compiler

[compelem](https://github.com/holyhigh2/compelem) 的**编译器**。

compelem 的装饰器与模板语义全部在编译期完成：运行时导出的装饰器只是 no-op 存根，组件视图的唯一来源是编译器注入的 `static __ce_static__.buildTemplate`。**不挂本插件，组件实例化会直接抛错**。

## 安装

```bash
npm i -D @compelem/compiler
```

同时宿主需要安装运行时与 peer 依赖：

```bash
npm i compelem myfx
```

`myfx` 以 peerDependency 形式存在（不内联进产物）；`compelem` 为可选 peer，装上后包管理器会校验版本是否对齐。

## 接入（Vite / Rolldown）

```ts
// vite.config.ts
import { defineConfig } from 'vite'
import { compelemCompiler } from '@compelem/compiler'

export default defineConfig({
  plugins: [compelemCompiler()],
  // @tag 用类名注册，压缩时保留类名
  esbuild: { keepNames: true },
})
```

TypeScript 需开启 `experimentalDecorators`：

```json
{ "compilerOptions": { "experimentalDecorators": true } }
```

插件以 `enforce: 'pre'` + `transform` 工作，在 TS→JS 转换前注入编译产物，产物保留 `__ce_static__` 供运行时直接建模板。

## 版本对齐

编译器与 `compelem` 运行时**按同一 minor 版本发布**（当前均为 `0.30.x`）。升级时请同步升级两者：

- `peerDependencies.compelem: ^0.30.0-0`（含 `0.30.x` 预发布）会在宿主版本漂移时给出安装告警；
- 编译产物依赖运行时契约（`CompiledStatic`），跨 minor 混用不受支持。

## Bundler 支持

| Bundler | 状态 |
|---|---|
| Vite / Rolldown | 支持（`compelemCompiler()`） |
| Rollup | 可用同名 transform 插件形态接入 |
| webpack / rspack | 待提供 unplugin 统一工厂 |

## 选项

| 选项 | 默认 | 说明 |
|---|---|---|
| `conventions` | `'error'` | 约定检查力度：`'error'` 阻断构建 / `'warn'` 仅提示 / `'silent'` 关闭 |
| `knownTags` | — | 额外已知组件标签（跨文件 `@tag` 由插件自动预扫） |
| `verbose` | `false` | 输出每个文件的编译诊断 |
| `emitJs` | `false` | 调试用：把编译产物写到源文件同级（`foo.ts` → `foo.js`） |
| `debugSourceMap` | `false` | 关闭 sourcemap 回传 |

## 诊断码速查

`E-*` 默认阻断构建（可降级为告警），`W-*` 恒为提示。

| 码 | 含义 |
|---|---|
| `E-TAG-ARG` / `E-TAG-DUP` | `@tag` 实参不可静态解析 / 同文件标签重复 |
| `E-PROP-ARG` / `E-PROP-TYPE` / `E-PROP-CASE` / `E-PROP-ASSIGN` | prop 选项非法 / 缺 type / 属性名冲突 / 组件内改写 prop |
| `E-STATE-ARG` / `E-COMPUTED-ARG` / `E-QUERY-ARG` | state / computed / query 的实参或选项非法 |
| `E-COMPUTED-NOT-GETTER` / `E-CSSCOPE-TARGET` / `E-DECO-TARGET` | 装饰器挂错目标 |
| `E-DECO-COEXIST` | 五族装饰器与其他装饰器同居同一成员 |
| `E-EMITS-ARG` / `E-EMIT-ARG` / `E-EMIT-UNDECLARED` | `@emits` 不可解析 / emit 实参不可解析 / 未声明事件 |
| `E-WATCH-ARG` / `E-WATCH-SOURCE` | `@watch` 的 source / options 非法或字段不存在 |
| `E-RESOURCE` | `@resource` loader / 选项 / 字段名不符合约定 |
| `E-EVENT-FN` / `E-EVENT-DUP` / `E-EVENT-MODIFIER` / `E-MUTATE-MODIFIER` | 事件处理器非函数 / 同事件重复绑定 / 修饰符无效 / `@mutate` 缺类型修饰符 |
| `E-PROP-INTERP` / `E-REF-TYPE` / `E-MODEL-CHAIN` / `E-FOREACH-KEY` | 属性插值 / ref / model / forEach key 的静态约定 |
| `E-DIRECTIVE-DUP` / `E-DIRECTIVE-SCOPE` / `E-SUPER-IN-TEMPLATE` / `E-INLINE-SCOPE` | 指令重复或错位 / 模板内 `super` / 内联作用域越界 |
| `W-PROP-CUSTOM-CTOR` / `W-PROP-CASE` / `W-FIELD-OPT-DEAD` / `W-LIFECYCLE-TYPO` | 自定义构造器提示 / prop 命名 / 无效选项 / 生命周期拼写 |
| `W-EVENT-NO-HANDLER` / `W-EVENT-COMP-MODIFIER` / `W-TRANSITION-OPT` / `W-TRANSITION-SPEC` / `W-CTOR-SUPER` | 事件与过渡的静态提示 |

完整实现见 `src/analyze/conventions.ts` 与 `src/analyze/template-rules.ts`。
