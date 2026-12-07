# Changelog

## 0.30.0-beta.13

### 修复

- 依赖表 `biMap` 改为无原型对象（`Object.create(null)`）：依赖根名可能是 `constructor` / `__proto__` / `toString` 这类标识符（如模板里写 `this.constructor.name`），在普通 `{}` 上取到的是 `Object.prototype` 成员——真值但没有 `push`，直接炸 `TypeError: arr.push is not a function`，组件被报成「未通过静态分析」。`build-vars.ts` 两处（主模板 / 子模板）同步修。
- 结构指令点（`execEach`/`execCond`）改为无条件 exec，主模板与子模板两条发射路径共用 `dirExecStmt`：`args[0]`（条件/集合）不变 ≠ 点内无变化——等值集合/恒真条件仍需经 REFRESH/UPDATE 换当轮回调刷新分支内数据。TAG 位 `execDir` 保留值守卫（args[0] 即数据本身）。需配套同版本 compelem 运行期（`up.value` 回写 + `__fx` 门控重跑）。
- `@resource` 保留名补 `on` / `once` / `off` / `provide` / `inject`，并同步另两处 `CompElem` 成员手工镜像（`conventions.ts` 的 `COMPELEM_MEMBERS`、`template-rules.ts` 的 `KNOWN_BASE_MEMBERS`；另加 `internals` / `eventRoot`）：三者已是实例方法，同名资源会在原型链检查处被跳过、访问器静默不安装。此前编译期不报（运行期 DEV 才告警），现在按 `E-RESOURCE` 阻断。

### 新增

- 字面占位符编译错误：模板源码直接书写 `⟬Ċ⟭` 时 `buildTemplateHTML` 逐 quasi 阻断（与实体解码守卫对称），防止字面标记被运行期 walk 误判为插值。
- `E-EVENT-DUP`（阻断）：同一元素上同一事件名只允许一条绑定，修饰符不区分（`@click.stop` + `@click.prevent`、`@mutate.attr` + `@mutate.tree` 均判重复）——多路逻辑在回调内分支，多类型观测写组合修饰符。动态 `@event` 路径编译期不可见，运行期保持原生多监听语义。
- `E-DIRECTIVE-DUP` 扩展到自定义指令：TAG 位整插值按调用名（`directiveName` / `moduleBindingName`）查重，同种指令同一元素只允许一次。
- 移除 `W-MUTATE-MERGE`（被 `E-EVENT-DUP` 吞并：重复 `@mutate.*` 不再合并提示，直接阻断）。
- 版本对齐策略：新增可选 peer `compelem: ^0.30.0-0`（`peerDependenciesMeta.optional`，范围含 `0.30.x` 预发布），宿主安装运行时后由包管理器校验 minor 是否对齐；README 补接入步骤、选项表、诊断码速查与 bundler 支持矩阵。

### 文档

- 修正 watch-extract / field-extract 的失实「运行时装饰器兜底」注释：运行期装饰器是 no-op 存根，提取失败的安全网是 E 码阻断构建（all-or-nothing），不存在运行期兜底路径。

### 其它

- 新增仓库内测试套件 `test/*.test.mjs`（`npm test` = `node --test`，零浏览器依赖）：过渡选项告警码正反例、保留成员名、`when` 第三参、`splitPlan` 切片与独立参考语义逐例对照、模板守卫、`@resource` 产物与 `E-RESOURCE` 全谱（删字段 + `__rl_`/`__rs_` 方法、选项进静态表、各类越界用法的报错与提示）。原作于兄弟 harness 目录的手写 CDP 探针随之一并退役。
- `.gitignore` 补 `.workbuddy/`。
- 诊断文案口径：编译器 E/W 码说明统一中文（面向开发者的构建指引）；运行期 console 归 compelem 侧，统一英文。