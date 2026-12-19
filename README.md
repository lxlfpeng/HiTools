# HiTools Electron

独立的开发者桌面工具箱，当前版本为 1.0.0-alpha.1。项目沿用 HiTools 图标，源码、构建和偏好设置均与 Swing 工程分开。

## 本地运行

使用 Node.js 22.13+ 和 npm。当前在 Apple Silicon、Node.js 24 上完成测试。

```sh
npm ci
npm run dev
```

| 命令 | 用途 |
| --- | --- |
| `npm test` | 运行 ADB、JSON、原子保存、JWT、时间戳、文本和偏好设置测试 |
| `npm run typecheck` | 检查 TypeScript 类型 |
| `npm run build` | 构建主进程、预加载脚本及渲染界面至 out |
| `npm run preview` | 运行已有的生产构建 |
| `npm run test:smoke` | 构建后在临时配置目录运行 Electron 窗口测试，截图输出至 release |
| `npm run test:adb:regressions` | 在 macOS 或 Linux 桌面用临时 ADB 测试程序验证传输冲突、进程归属、用户切换、设备刷新、无线断开、日志归属和界面操作，无需连接设备 |
| `HITOOLS_ADB_SERIAL=emulator-5554 npm run test:adb` | 用指定的已解锁 Android 测试模拟器验证九个 ADB 页面 |
| `npm run test:json` | 构建后运行 JSON 换行、窗口交互、转实体入口和大文件回归测试 |
| `npm run test:json:large` | 单独验证 5 MiB JSON 在前台、隐藏及恢复窗口后的格式化、搜索联动和完整输出 |
| `npm run test:review` | 用临时配置验证文件异常、会话迁移、搜索分页和各工具回归场景 |
| `npm run lint` | 检查源码及测试 |
| `npm run format` | 统一源码与测试格式 |
| `npm run pack` | 构建当前平台的应用目录 |
| `npm run dist` | 构建安装包至 release |

macOS 包名为 HiTools Electron，使用本地临时签名。公开分发前需要另行配置开发者签名和公证。Windows、Linux 仅预设打包目标，尚未验证。

## 界面与工具

侧栏按 Swing 版的六个分组排列。点击组名可独立折叠或展开，点击工具直接打开。收窄侧栏后仍可用图标切换工具。首页搜索同步筛选侧栏，清空搜索恢复折叠状态。首页、收藏和最近使用支持网格和列表视图。外观支持跟随系统、浅色、深色。按下 ⌘ K 搜索全部工具，回车打开首个可用结果。⌘ B 切换侧栏，⌘ , 打开设置，⌘ / 显示快捷键。在 Windows 和 Linux 上使用 Ctrl。

| 可试用工具 | 当前范围 |
| --- | --- |
| JSON 格式化 | 多标签、四空格格式化、压缩、转义、树形预览和搜索。保留大整数和键顺序，拒绝重复键 |
| 时间戳转换 | 实时钟、时区选择、单次和批量转换、时间偏移和时间差 |
| JWT 解析 | 自动解析头部和载荷，显示时间字段，不验证签名 |
| 文本处理 | 统计、逐行处理、命名与标点转换、编码转换、文件读写 |
| 哈希计算 | 计算文本和文件的 MD5、SHA-1、SHA-256、SHA-512，支持比对与大小写切换 |
| UUID 生成 | 单次生成 1 到 1000 个 UUID v4 |
| ADB 管理 | 连接 Android 设备并进行文件、应用、进程、性能、终端、布局、截屏和日志操作 |

UUID 生成保留 Electron 现有实现，Swing 版尚无完整对应页面。JSON 转实体与 Swing 1.0.0 一致，打开“功能待开发”页面，尚不生成实体类。代码格式化、内容对比、正则表达式、加解密和二维码生成已标为待迁移。

在 JSON 页使用 Ctrl+N 新建标签，Ctrl+O 打开文件，Ctrl+S 保存，Ctrl+L 切换布局，Ctrl+D 清空。macOS 下用 Ctrl+F 格式化、⌘ F 搜索，其他平台用 Ctrl+Shift+F 格式化、Ctrl+F 搜索。右键点击标签或树节点可查看相应操作。

切换工具会保留当前窗口的工作内容。默认不跨重启保存输入。主动开启「启动时恢复上次会话」后，JSON 标签会以明文保存在偏好文件同目录的 `session.json`。旧版浏览器本地存储中的会话在首次成功迁移后清除。正常退出时如果会话保存失败，可以取消退出。关闭选项会清除快照。会话不保存 JWT 等其他工具的输入。

偏好设置仅记录主题、布局、侧栏状态、折叠的分组、收藏和最近使用的工具 ID 等。关闭最近使用会清空记录。macOS 偏好文件位于 `~/Library/Application Support/HiTools-Electron/preferences.json`。

## ADB 管理

打开「Android 工具 → ADB 管理」后开始查找本机 Android SDK 和 PATH 中的 ADB。找不到时点击右上角齿轮选择 `platform-tools/adb`（Windows 下为 `adb.exe`）。自定义路径保存在用户配置目录的 `adb-path.txt`。安装包不含 ADB 可执行文件。

连接 USB 调试设备并授权，或点无线图标输入地址。新设备先用无线配对端口和配对码配对，再使用连接端口连接。列表每 4 秒刷新，已选设备掉线后需手动选择其他设备。

| 标签 | 操作 |
| --- | --- |
| 概览 | 查看硬件、系统、存储、电量和网络，复制字段，发送遥控按键，调整字体缩放，管理正反向 TCP 映射 |
| 文件 | 输入绝对路径后按 Enter 打开，Esc 取消编辑。编辑时暂停当前目录的文件操作。可双击目录，切换列表和图标，上传、下载单个文件。上传到同目录的临时文件，传输成功后再替换目标。下载和导出 APK 时，若检测到本地目标在传输期间被创建或修改，会取消保存。支持新建目录、重命名、删除，预览 4 MiB 以内的文本或图片 |
| 应用 | 默认列出用户应用，可包含系统应用。支持安装 APK、启动、停止、启用、禁用、清除数据、卸载和导出基础 APK。应用操作绑定列表中的 Android 用户，切换用户后需要刷新并重新选择。拆分安装的应用还需其他 APK 才能完整重装 |
| 进程 | 查看 PID、用户、驻留内存和 CPU 时间，按应用过滤，每 5 秒自动刷新。停止前核对 PID、UID 和进程名，设备无法提供包 UID 时仅查看进程 |
| 性能 | 查看总 CPU、各核心、内存、电池和前台应用的估算 FPS。保留最近 60 次采样，受系统权限限制的指标可能缺失 |
| 终端 | 多个交互式设备 Shell，支持快捷命令。切换 ADB 标签保留连接，切换设备或离开 ADB 管理时关闭。再次进入时仅连接当前显示的终端 |
| 布局 | 在界面静止时读取 UI Automator 组件树。可在截图和树之间定位，搜索属性、显示边框、保存 XML |
| 截屏 | 重新截取、缩放、旋转并保存 PNG，受保护窗口可能显示黑屏 |
| 日志 | 按正文、标签、包名或级别过滤 Logcat。包名取自采集时的进程快照，PID 复用后不会改写已记录的归属。支持暂停、跟随、复制和保存，最多保留 5000 行。切换标签会保留已显示的日志和暂停状态。清屏只移除本地显示，清空设备日志需要确认 |

主进程按序列号运行 ADB。读取应用详情时在设备的 `/data/local/tmp` 临时运行 HiTools 的只读查询程序，结束时清理。系统限制执行时退回包名列表。查询程序源码和许可在 `scripts/android`，可用 JDK、Android SDK 36 和 Build Tools 36.0.0 运行 `bash scripts/android/build.sh` 重建。常规构建直接使用 `build/apps.dex`。

## 大文件回归测试

`npm run test:json:large` 直接启动本地构建的 Electron，保留默认后台调度。前台和隐藏窗口各使用独立临时配置，每轮上限 35 秒。测试恢复 51,000 条记录，格式化后查找文末唯一的 `needle_Bench`，最后校验保存的全部 357,005 行。需要可显示窗口的桌面环境。

窗口隐藏时，动画帧可能暂停。主进程通过编辑器内容、搜索计数、树和表格的选中结果判断处理完成。恢复窗口后另外检查高亮是否位于编辑器视口内。日志时间是启动以来的累计值，不能直接与原先包含绘制等待的操作耗时比较。

## 工程结构

- `src/main/index.ts` 管理 Electron 窗口、菜单、单实例、权限和本地设置。
- `src/preload/index.ts` 通过 contextBridge 暴露受限的桌面接口。渲染进程启用沙箱和上下文隔离。
- `src/shared/settings.ts` 定义跨进程接口和持久化字段白名单。
- `src/renderer/src/App.tsx` 提供 React 主界面、主题、快捷键和导航。
- `src/renderer/src/store.ts` 使用 Zustand 管理历史栈、搜索和偏好更新。
- `src/renderer/src/catalog.ts` 统一定义工具分组、搜索词、图标和按需加载入口。
- `src/renderer/src/features/` 按工具拆分实现。JSON 编辑器、树形预览及解析线程位于 `features/json-ui/`。

## 接入下一个工具

以 Swing 版 HiTools 的实际窗口和源码为准。用相同窗口尺寸、主题和数据对照控件位置、配色、字体及间距，核对默认状态、菜单、快捷键、操作结果和异常处理。首页、收藏、最近使用和搜索继续沿用 Electron 的入口。子工具没有对应页面时先确认设计。

1. 在 features 下新增默认导出的 React 组件，计算逻辑尽量提取为可独立测试的函数。
2. 在 catalog 中为对应条目添加 `view: lazy(() => import('./features/Example'))`，沿用既有 ID。侧栏、收藏和搜索会自动使用该条目。
3. 如需访问系统，通过主进程实现具体操作，校验参数并在 preload 中按需暴露类型化方法。
4. 在 tests 下补充逻辑测试和窗口交互测试。执行 `npm run lint`、`npm test`、`npm run test:review` 和 `npm run test:smoke`。
