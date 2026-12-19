# San 示例兼容性与性能基准

本次使用 macOS 27.3、Apple M4、24 GiB 内存、Node.js 23.10.0、pnpm 11.2.2、TypeScript 7.1.2 和 San 3.15.6。项目版本以当前锁文件为准。

## 示例兼容性

样本取自 [baidu/san 的固定提交 7818ad3](https://github.com/baidu/san/tree/7818ad38bda7c48cd4a296ce8568f23ec1b1d400/example)。两个项目都声明依赖 San `^3.7.5`。测试将原始组件放进独立的严格模式工程，以真实 `tsc` 检查每个文件的诊断，不运行示例的 webpack、路由或业务脚本。

[JavaScript 选项对象](type-checking.md#javascript-options)支持加入后，16 个直接导出和 4 个 `connect.san` 包装组件都能进入模板检查。以下结果使用默认的 `checkJs` 设置，保留原目录和相对导入，仅复制 `.san` 文件。脚本依赖是否齐全、业务运行结果和完整项目构建均未验证。

| 上游项目                                                                                                            | 原始组件 | 无诊断 | 模板诊断 |
| ------------------------------------------------------------------------------------------------------------------- | -------: | -----: | -------: |
| [todos-esnext](https://github.com/baidu/san/tree/7818ad38bda7c48cd4a296ce8568f23ec1b1d400/example/todos-esnext/src) |       10 |      8 |        3 |
| [todos-store](https://github.com/baidu/san/tree/7818ad38bda7c48cd4a296ce8568f23ec1b1d400/example/todos-store/src)   |       10 |      6 |        8 |

- 两个项目的 `ColorPicker.san` 都在字符串上读取 `item.title`。两个 `Form.san` 各有两处双向绑定写入计算属性 `endTimeDate` 和 `endTimeHour`，按当前只读规则报告 TS2540。
- [todos-store 的 CalendarLayer](https://github.com/baidu/san/blob/7818ad38bda7c48cd4a296ce8568f23ec1b1d400/example/todos-store/src/ui/CalendarLayer.san) 绑定 `prevMonth`，脚本写成了 `presanonth`，第 4 行第 47 列报 TS2339。
- **已知误报**　[TimePicker](https://github.com/baidu/san/blob/7818ad38bda7c48cd4a296ce8568f23ec1b1d400/example/todos-store/src/ui/TimePicker.san) 在运行时给 `TimePickerLayer` 设置 `left`、`top`、`datasource` 和 `value`。这四个字段未在接收组件内声明，均报 TS2339。
- **已知漏报**　静态可见的 store 状态键、`this.data.get/set` 的字面量根字段缺少类型来源时按 `any` 处理，无法检查这些值的深层属性。空数组缺少元素声明时同理。

### 模板回归

[默认测试](../tests/compatibility.spec.ts)使用[本地样本](../tests/fixtures/baidu-san/)和[上游 MIT 许可证](../tests/fixtures/baidu-san/LICENSE)。其中 `ColorPicker.san`、`TimePickerLayer.san` 来自 `todos-esnext/src/ui/`，`Add.san` 来自 `todos-store/src/category/`。先检查原文件，再保留模板并用最小的 TypeScript 实现替换脚本，分别验证以下行为。

| 场景                     | 结果                                                                                                                    |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| ColorPicker 的字符串数组 | 模板读取 `item.title`，第 8 行第 18 列报 TS2339。改成 `item` 后通过                                                     |
| 可选数组的误报           | 之前在生成变量 `__san_items` 上报 TS18048。现将缺失或为 `null` 的数组按空数组处理，带索引和不带索引的循环都保留元素类型 |
| TimePickerLayer 的过滤器 | 将 `formatHour` 入参改为字符串，第 3 行第 121 列报 TS2345。若仅拼错过滤器名则漏报，因为映射器允许动态注册               |
| Add 的双向绑定           | 用修正后的 ColorPicker 作为有类型的子组件，把父组件的颜色改为数字，第 4 行第 35 列报 TS2345。字符串通过                 |

### 复现

默认 5 项测试无需网络。若已有上述提交的 San 源码，在第二条测试命令中把路径指向其根目录，可增加两个完整示例的检查。测试会核对每个项目的文件数量、错误码和坐标，再把各副本的模板替换为同一条未声明字段读取，逐个验证 TS2339，避免漏掉无诊断的文件。

```sh
pnpm build
pnpm test:run tests/compatibility.spec.ts
SAN_CHECKOUT=/path/to/san pnpm test:run tests/compatibility.spec.ts
```

## 性能基准

以下为 [M7 版本 f1412bd](https://github.com/Taragryen/san-content-mapper/commit/f1412bd) 的测量记录。在可使用文件监听和 `ps` 的 macOS 或 Linux 终端运行 `pnpm bench`。[基准脚本](../tests/benchmark.ts)会构建映射器，依次创建三个独立工程并输出 JSON，含每次编辑的耗时。每个组件都有数组循环、索引、插值和点击事件，组件之间没有依赖。此项单独运行，不在 CI 中设性能门槛。

| 文件数 | 冷启动 ms | 首次全量 ms | 编辑 P50 ms | 编辑 P95 ms | 进程组峰值 MiB | 单文件 RPC P50 / P95 ms |
| -----: | --------: | ----------: | ----------: | ----------: | -------------: | ----------------------: |
|    100 |      76.8 |       138.6 |        80.9 |        85.2 |          280.8 |               0.2 / 0.5 |
|  1,000 |      71.8 |       322.1 |       182.5 |       191.7 |          520.1 |               0.2 / 0.6 |
|  5,000 |      73.2 |       999.1 |       597.6 |       640.3 |        1,173.3 |               0.2 / 0.5 |

- **冷启动**从启动独立映射器到首次单文件转换返回，包含协议协商、打开工程和启动解析器。关闭 Node 编译缓存，保留操作系统文件缓存。同一进程随后测量单文件 JSON-RPC 往返并逐次比对生成文本和映射。这组调用只提交一个文件。
- **首次全量**从另行启动 `tsc --watch` 到首次检查结束，包含该进程自己的启动时间。每档各测一次，文件生成时间排除在外。
- **编辑延迟**从写入文件前计时到编译器报告该轮完成，包含文件监听、转换和类型检查。在同一文件中交替写入 `row.missing` 和 `row.title`，逐轮核对 TS2339 的位置或零诊断。预热两次，再测 20 次。P50 和 P95 分别取从快到慢的第 10 和第 19 个样本。
- **峰值内存**从全量到编辑结束，每次用 `ps` 汇总 watch 进程组的常驻内存（RSS），间隔约 100 毫秒。共享页可能重复计入，短时峰值可能漏采。

本次单文件转换往返的 P95 不超过 0.6 毫秒。完整编辑延迟随工程规模增长，但两组测量无法分离文件监听、转换次数和 TypeScript 重新检查各自的开销。下一步应统计每轮实际转换的文件数和耗时，再决定是否细分代码生成缓存或评估 Go 原型。
