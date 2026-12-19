# 测试与覆盖率

在仓库根目录执行。CI 使用 Node 22.13.0 和 24，开发工具由 pnpm 11.2.2 的锁文件固定。

```sh
pnpm install --frozen-lockfile
pnpm check
NODE_ENV=production pnpm test:run
pnpm test:coverage
```

- `pnpm check` 依次执行格式检查、构建、测试类型检查、类型感知 lint 和 Vitest。仍然只构建一次。
- `pnpm test` 和 `pnpm test:coverage` 都会先执行 `pnpm typecheck`，从干净目录可直接运行。`pnpm test:run` 复用已有的 `dist/`，改动源码后需先构建。
- 运行单个测试文件可用 `pnpm test:run tests/codegen.spec.ts`。确认生成 TS 的变化符合预期后，可用 `pnpm test:run tests/codegen.spec.ts -u` 更新内联快照，再检查差异。
- [CI](../.github/workflows/check.yml) 的两轮测试都使用真实 TypeScript 7.1.2 和 San 3.15.6。生产环境也要断言错误的 San 指令产生 `san1003`。

## M6 增量更新与声明

运行 `pnpm test:run tests/incremental.spec.ts` 可单独复测 [5 项用例](../tests/incremental.spec.ts)。测试使用真实的 TypeScript 7.1.2，临时工程和[跨组件用例](../tests/cross-component.spec.ts)共用[编译辅助函数](../tests/tsc.ts)。

- 两项 `tsc --watch` 测试按每轮编译结束的提示推进编辑，逐轮断言诊断数量、代码和坐标。第一项从字段拼错改到未完成的 `{{ user. }}`，恢复后验证新位置的字段错误，最后修正。第二项只改子组件，父模板的属性、事件、插槽诊断依次为 0、3、0 条。运行环境需要允许文件监听，单个 watch 进程的超时为 30 秒。
- 一项 `incremental` 测试在同一目录分三次启动编译器，确认生成了 `.tsbuildinfo`。只在插值前加入注释、中文和 emoji 时，字段诊断从第 9 列移到第 37 列，修正后消失。
- 两项声明测试只把 `*.d.san.ts` 复制到独立目录，开启 `allowArbitraryExtensions` 并检查声明本身。San 工程检查父模板的三类约束。纯 TypeScript 工程不配置映射器，也不传 `--runExternalCode`，验证默认导出的数据字段和具名类的方法参数。各工程共用仓库安装的依赖。

## M4 合入后的验收

在 Node 24.21.0、pnpm 11.2.2 下使用冻结锁文件离线安装。默认检查、生产环境复测和 V8 覆盖率运行均通过 7 个文件的 63 项测试。

- [诊断样例](../tests/fixtures.spec.ts) 24 项和[组件测试](../tests/component.spec.ts)中的 22 项运行真实 `tsc`。组件测试另有 1 项在进程内检查过滤器注册变化、模板缓存和 UTF-16 映射。
- [项目测试](../tests/project.spec.ts) 6 项、[降级测试](../tests/fallback.spec.ts) 2 项和 [stdio 测试](../tests/stdio.spec.ts) 1 项保留项目生命周期、跳过范围和真实 JSON-RPC 请求及 EOF 检查。
- [模板测试](../tests/template.spec.ts) 3 项和[代码生成测试](../tests/codegen.spec.ts) 4 项直接调用公开入口。过滤器用例检查输入表达式的根标识符和过滤器名称区间。内联快照覆盖 M4 的数据合并、computed、过滤器声明和条件分支。循环用例单独检查可写的 `let` 绑定和作用域。

全量报告覆盖 26 个源码文件，行覆盖 484/614（78.82%），分支覆盖 355/567（62.61%），函数覆盖 70/83（84.33%）。其中模板编译为 145/166 行，模板代码生成为 69/90 行，偏移映射为 14/14 行。子进程的执行范围见下文。

## Vue 上游怎么测

2026-12-18 查询 [npm 的版本标签](https://registry.npmjs.org/@vue%2fcontent-mapper)，`latest` 指向 `4.0.0-alpha.0`，`alpha` 指向 `4.0.0-alpha.14`。两者的仓库都是 `vuejs/language-tools`，包目录为 `packages/content-mapper`。测试运行器取决于仓库版本，具体测试行为还要看该包的用例。[v3.4.3 的包目录](https://github.com/vuejs/language-tools/tree/v3.4.3/packages) 中没有这个包。

### [v4.0.0-alpha.0](https://www.npmjs.com/package/@vue/content-mapper/v/4.0.0-alpha.0)

[包清单](https://github.com/vuejs/language-tools/blob/v4.0.0-alpha.0/packages/content-mapper/package.json) 和 [mapper.ts](https://github.com/vuejs/language-tools/blob/v4.0.0-alpha.0/packages/content-mapper/mapper.ts) 显示该版依赖 `@vue/language-core`。[根脚本](https://github.com/vuejs/language-tools/blob/v4.0.0-alpha.0/package.json) 先构建再跑 `vitest run`，[锁文件](https://github.com/vuejs/language-tools/blob/v4.0.0-alpha.0/pnpm-lock.yaml) 实际解析为 Vitest 4.1.11。[根配置](https://github.com/vuejs/language-tools/blob/v4.0.0-alpha.0/vitest.config.ts) 设置 60 秒超时，关闭文件并行和隔离。包内 [corpus.spec.ts](https://github.com/vuejs/language-tools/blob/v4.0.0-alpha.0/packages/content-mapper/tests/corpus.spec.ts) 直接从 Vitest 导入测试 API，生成临时项目配置，运行带 `--runExternalCode` 的真实 `tsc`，规范化诊断后比较快照。

### [v4.0.0-alpha.14](https://www.npmjs.com/package/@vue/content-mapper/v/4.0.0-alpha.14)

[包说明](https://github.com/vuejs/language-tools/blob/v4.0.0-alpha.14/packages/content-mapper/README.md) 和 [实现](https://github.com/vuejs/language-tools/blob/v4.0.0-alpha.14/packages/content-mapper/lib/mapper/contentMapper.ts) 显示语言核心已合入 mapper。[包清单](https://github.com/vuejs/language-tools/blob/v4.0.0-alpha.14/packages/content-mapper/package.json) 没有独立测试脚本。[根脚本](https://github.com/vuejs/language-tools/blob/v4.0.0-alpha.14/package.json) 构建后调用 `node --test`，关闭隔离并设并发为 1。[CI](https://github.com/vuejs/language-tools/blob/v4.0.0-alpha.14/.github/workflows/test.yml) 使用 Node 24，在 Windows 和 Ubuntu 上执行 `npm run test`。

包内 [fixtures.spec.ts](https://github.com/vuejs/language-tools/blob/v4.0.0-alpha.14/packages/content-mapper/tests/fixtures.spec.ts) 使用 `node:test` 和诊断快照，[virtualCode.spec.ts](https://github.com/vuejs/language-tools/blob/v4.0.0-alpha.14/packages/content-mapper/tests/virtualCode.spec.ts) 另行检查生成代码，[resolveCodeOffsets.spec.ts](https://github.com/vuejs/language-tools/blob/v4.0.0-alpha.14/packages/content-mapper/tests/resolveCodeOffsets.spec.ts) 直接断言偏移转换。在上述版本的测试配置中没有找到 mapper 专用的覆盖率门槛。

## 本仓库的迁移选择

1. 为按文件查看 V8 覆盖率和审查生成 TS 的内联快照，引入 [Vitest 4.1.12](https://www.npmjs.com/package/vitest/v/4.1.12) 与同版 [@vitest/coverage-v8](https://www.npmjs.com/package/@vitest/coverage-v8/v/4.1.12)，仅增加这两项开发依赖。代价是增加测试工具链和锁文件体积。沿用 Vitest 默认文件隔离和并行，临时工程各自独立。[配置](../vitest.config.ts) 给每项测试 35 秒，容纳错误版和修正版各一次 15 秒的编译超时。协议测试沿用 10 秒。
2. 原有 20 项保留 `node:assert/strict`、13 项真实编译、6 项项目状态与映射检查、1 项 stdio JSON-RPC 测试。改用 `import { test } from 'vitest'`，清理资源用 `t.onTestFinished(...)`，移除 Oxlint 对 `node:test` 的 Promise 例外。保留诊断数量、顺序、坐标、进程退出码和 EOF 检查。
3. [模板测试](../tests/template.spec.ts) 新增 3 项，检查方法与数据根标识符、动态下标、管道与引号、重复读取、隐式 tbody 和错误范围。[生成代码测试](../tests/codegen.spec.ts) 新增 4 项，检查条件分支的虚拟 TS 快照、循环作用域、生成名冲突、重复标识符的 UTF-16 映射和合成前缀的零长锚点。

## 按文件查看覆盖率

```sh
pnpm test:coverage tests/template.spec.ts
pnpm test:coverage tests/template.spec.ts --coverage.include=dist/lib/template/expression.js
pnpm test:coverage
```

第一条筛选测试文件，第二条再筛选被测模块，第三条恢复全量报告。包的公开入口加载 `dist/**/*.js`，V8 采集执行的 JS，再通过 `tsc` 的 source map 映射到 `src/**/*.ts`。筛选被测模块时使用构建后的 JS 路径，直接传入源码路径可能导致覆盖率为零。每次运行会覆盖上次报告。终端逐文件显示，含已达 100% 的文件。可打开 `coverage/index.html` 查看未覆盖行，或读取 `coverage/coverage-summary.json` 的绝对路径键。纯类型或转导出文件可能没有可执行行。

V8 统计 Vitest 测试进程内加载的模块。独立启动的 `tsc`、其拉起的 mapper、协议测试的 `dist/start.js` 和原生 TypeScript API 进程无覆盖率合并。迁移初期在 `9c5b845` 上单独执行 `pnpm test:coverage tests/fixtures.spec.ts tests/stdio.spec.ts` 时，14 项通过，源码行命中 0/312。全量报告里 `stdioServer.ts` 仍为 0/14，协议行为由真实请求和退出断言验证。当前记录基线，暂不设覆盖率门槛。

## 迁移期间的历史验收

基于 [9c5b845](https://github.com/Taragryen/san-content-mapper/commit/9c5b845)，在 macOS arm64 上用 Node 24.21.0 复跑迁移前的 `node:test`，默认和生产环境均为 20/20。迁移后在 Node 22.13.0 和 24.21.0 上核对冻结锁文件安装、`pnpm check`、`NODE_ENV=production pnpm test:run`、`pnpm test:coverage`。独立版本均通过 27/27，含 M3 的临时副本均通过 40/40。未在 GitHub 托管的 Ubuntu runner 上执行。

下表用同一份 Vitest 配置比较原 20 项和新增 7 项后的结果。全量报告的 HTML 非空，JSON 中 25 个源码文件与 `src/` 一一对应，未重复统计 `dist/`。映射模块原先已经全覆盖，新断言加强了对每个元组字段的验证。

| 范围                             | 行     | 分支   | 函数   |
| -------------------------------- | ------ | ------ | ------ |
| 原 20 项                         | 85.57% | 64.76% | 79.66% |
| 全部 27 项                       | 92.62% | 83.33% | 89.83% |
| `template/compileTemplate.ts`    | 81/84  | 69/89  | 11/11  |
| `template/expression.ts`         | 32/34  | 30/37  | 5/5    |
| `codegen/template.ts`            | 39/39  | 20/20  | 4/4    |
| `mappings/resolveCodeOffsets.ts` | 14/14  | 6/6    | 1/1    |

### 合入 M3 时

- 临时副本使用同一时点的 M3 源码和测试。保留 `fixtures.spec.ts` 的 11 项新增用例和多行诊断分组，只改首行导入。保留 `fallback.spec.ts` 的 2 项，改导入并把 `t.after(mapper.dispose)` 换成 `t.onTestFinished(mapper.dispose)`。后续新增的 `*.spec.ts` 也要迁移测试 API，避免 Vitest 收集不到用例。
- 首轮快照发现 M3 为允许双向绑定写回，将循环声明从 `const` 改成 `let`。当时的循环作用域断言接受两种声明，并检查局部变量和外层引用。M3 的真实编译用例继续检查可写性。条件分支仍比较完整快照。
- 40 项包含原 20 项、M3 的 13 项和本次 7 项。M3 副本源码范围扩大，行覆盖 384/443，分支 259/326，函数 61/69。其中 `codegen/template.ts` 行覆盖 53/70，事件与写入等路径还需更多进程内用例。该结果仅覆盖 M3 快照，未纳入其后的 M4 组件声明测试。
