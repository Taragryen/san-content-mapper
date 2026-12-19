# M4 组件类型评审记录

## 显式泛型与可选字段（09）

- **复现**　在 San 3.15.6 中调用 `defineComponent<Data>({ save(id: number) {}, computed: { ... } })`，原始返回类型的第二个泛型默认为 `{}`。另一个方向上，省略泛型并声明 `initData(): { user?: { name: string } }`，从实例的 `d` 读取时会丢失可选性。
- **影响**　前者会把已声明的方法判为不存在，后者会漏掉无保护的 `user.name`。虚拟脚本现在对单个显式泛型分两步推断，沿用 San 工厂的参数和返回类型。无显式泛型的工厂直接使用 `initData` 返回类型。两种情况均有真实编译回归用例。
- **建议**　升级 San 声明时复测这两种写法，尤其关注工厂重载、上下文 `this` 和脚本诊断。冲突字段目前按 computed、显式泛型、initData、dataTypes 的顺序取第一个，保留其可选性。该优先级用于模板检查，不验证多份声明是否相互兼容。

## 运行时校验器和过滤器（09、10）

- **复现**　`dataTypes: { title: DataTypes.string }` 的运行时校验器允许 `null` 和 `undefined`。把校验器赋给局部变量再引用时，San 的声明只留下通用校验器类型。将过滤器放到独立变量后写成 `filters: registry`，或运行时注册 `format`，也无法从内联对象列出键。
- **影响**　可选字段目前按 TypeScript 可选属性处理，显式的 `null` 需要在数据类型中声明。无法识别的校验器回退为 `unknown`。没有静态注册信息的过滤器保留输入及参数检查，名字进入 `ir.skipped`，链中经过该步骤的结果不再约束下一步的输入。
- **建议**　需要精确检查时使用显式数据泛型和内联过滤器表。扩展解析前先确定可选字段的空值约定，并补充对象展开覆盖同名键、局部变量重赋值和外部注册的正反用例。

## 内联过滤器的默认参数（10）

- **复现**　在 `defineComponent` 中写 `filters: { label(id: number, prefix = '') { return prefix + id; }, increment(n: number) { return n + 1; } }`。令 `id` 为数字，检查 `{{ id | label | increment }}` 和 `{{ id | label(id) }}`。
- **影响**　San 3.15.6 的 `ComponentDefineOptionFilters` 对额外参数提供 `any[]` 上下文，导致 `prefix` 和返回值都可能为 `any`。上述两处 TS2345 均会漏报，模板检查沿用脚本签名。
- **建议**　显式标注 `prefix: string = ''`，或单独声明函数后通过 `filters: { label, increment }` 引用。两种写法都纳入了正反测试。若要强化内联推断，需同时验证对脚本上下文类型和隐式 any 诊断的影响。
