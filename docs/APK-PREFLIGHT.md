# APK 分析合并前检查

**历史检查记录。** 以下差异和测试结果对应合并前的工作树快照。后续整合以主工程 `4ccbdd5` 和 APK 分支 `0dbf4e4` 为基础，已处理下列 8 处冲突。保留 ApkCheckPack 内置规则，公开分发授权和 Windows 原生安装验证仍待确认。

## 一、两个工作树的差异

检查基于本机 `main` 的 `2ee2df2` 和 `feature/apk-analysis` 的 `7470400`，共同祖先为 `2ee2df2`。只检查提交会漏掉主工程上的未提交内容和大部分后续 APK 功能。没有执行分支合并、暂存、提交或推送。

以共同祖先为基准，分别读取两个工作树的 `git diff --name-only` 和 `git ls-files --others --exclude-standard`，对共同修改路径用 `git merge-file --stdout --diff3` 在内存里检查冲突。主工程有 19 个已跟踪文件改动和 34 个未跟踪文件。APK 工作树有 60 个已跟踪文件差异和 38 个未跟踪文件，含本报告。双方共同改动 11 个文件，6 个文件存在 8 处文本冲突。主工程在检查期间仍有变更，实际整合时需要针对当时的内容重查。

| 文件 | 冲突数 | 整合时要保留的行为 |
| --- | ---: | --- |
| [Adb.tsx](../src/renderer/src/features/adb/Adb.tsx) | 3 | 保留投屏对在线会话的要求和内嵌视图。设备会话 ID 必须传入 Target，供 APK 分析校验。不能仅用非空断言消除可选值差异 |
| [ADB 主进程](../src/main/adb/index.ts) | 1 | 断连时同时解绑投屏、清空扫描列表、终止统计和单包读取。核查切换 ADB 路径、关闭窗口和取消退出时的资源释放 |
| [预加载接口](../src/preload/index.ts) | 1 | 同时保留投屏操作、读取 APK 和取消传输，检查涉及各窗口的 IPC 监听范围 |
| [共享接口](../src/shared/adb.ts) | 1 | 与预加载接口同步，保留投屏方法、APK 分块传输类型和扫描结果类型 |
| [打包配置](../electron-builder.yml) | 1 | 同时保留 scrcpy-server.jar、scrcpy、Tango 和 Mediabunny 声明、apps.dex、Android 许可及整个 apk-rules 目录 |
| [工具说明](../README.md) | 1 | 保留投屏介绍、APK 分析和应用统计入口，更新测试说明 |

另 5 个文件文本不冲突，仍需检查以下组合行为。

- `package.json`、`package-lock.json` 同时保留投屏依赖和 ZIP 依赖，用干净目录执行 `npm ci`，验证锁文件和依赖树。
- `src/main/adb/client.ts` 中投屏旧设备兼容逻辑应限定在投屏客户端。检查应用安装仍调用主工程的 `installApks`，APK 读取仍可取消。不要让投屏专用 shell 回退改变文件传输的退出码判断。
- `src/renderer/src/catalog.ts` 和 `tests/smoke.mjs` 需要同时覆盖新增的工具入口、投屏标签和无效 APK 提示。
- 两个工作树的新增文件均需要纳入后续提交。尤其检查投屏目录、安装模块、分析读取器、统计目录、权限字典、许可证和测试样本。现阶段未验证两套功能共同运行。

## 二、第三方授权证据

| 来源 | 核查结果 |
| --- | --- |
| [LibChecker/tgbot](https://github.com/LibChecker/tgbot/blob/37ec2548775dc7c4ae4545fea44b8b4e9e21ec48/LICENSE) | Apache-2.0。随包许可与本地固定提交一致。签名、契约和标记模块逐字节相符，APK 解析器变更已标注 |
| [LibChecker-Rules](https://github.com/LibChecker/LibChecker-Rules/blob/50b60fe3381e02b6f6078df36f4c72aa7bc599f8/LICENSE) | 数据版本 50。按 manifest 的来源提交核对原始 LICENSE，与 rules-LICENSE 一致。两个[备用图标](../build/apk-rules/icon-attribution.md)也已核对各自对应提交的 Apache-2.0 许可。品牌标识使用范围未逐个核准 |
| [Android 权限说明](https://source.android.com/docs/setup/about/licenses) | 本地 SDK Platform 36 中文资源头部包含 AOSP 版权及 Apache-2.0 标记。已在 [NOTICE](../build/apk-rules/NOTICE.txt) 说明转换和补充内容 |
| ZIP 处理 | yauzl 3.4.0、yazl 3.3.1、pend 1.2.0 和 buffer-crc32 1.0.0 均为 MIT。本次补入[原始版权及许可文本](../build/apk-rules/zip-LICENSES.txt)，并增加[测试](../tests/apkLicenses.test.mjs)核对安装版本和许可证。两个 @types 包仅在开发时使用 |
| [ApkCheckPack](https://github.com/moyuwa/ApkCheckPack/tree/8dcbb272c3cdd0c195c3aebaddc471ee69580ef3) | **再分发授权未确认。** 本地与上游 HEAD 均为 8dcbb27。未在仓库、README 和所用数据文件找到明确覆盖转换和分发的授权。使用的是 [pack](https://github.com/moyuwa/ApkCheckPack/blob/8dcbb272c3cdd0c195c3aebaddc471ee69580ef3/pkg/pack/data.go) 和 [anti](https://github.com/moyuwa/ApkCheckPack/blob/8dcbb272c3cdd0c195c3aebaddc471ee69580ef3/pkg/anti/data.go) 两份规则。当前三个测试包均内置了这两份数据 |

核查范围为 APK 功能新增的来源和打包内容，未对整个 HiTools 依赖树做法律审计。参考 [Apache-2.0 第 4 条](https://www.apache.org/licenses/LICENSE-2.0#redistribution)、[MIT 条款](https://opensource.org/license/mit)和 [GitHub 对无许可仓库的说明](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository)。上游公开可读不足以确认允许随软件分发。建议先保存可追溯的许可依据。如未取得授权，发布前应移除或替换相关数据，并同步处理依赖它们的更新、回退、缓存及功能提示，仅关闭自动更新仍会留下内置数据。

**授权询问草稿，未发送**

> 您好，我们希望在 HiTools 中使用 ApkCheckPack 的 pkg/pack/data.go 和 pkg/anti/data.go，将加固和安全特征规则转换为 JSON，随桌面应用离线提供，并让用户从上游更新。请问是否允许转换、修改和再分发这两份数据？许可是否覆盖公开源码、二进制安装包、商业使用和后续更新？如有特定署名、许可文本或第三方规则限制，请告知。谢谢！

## 三、兼容性验证

使用当前 APK 工作树和 Electron 45.7.0，所有产物只保留在本机。ADB 回归使用模拟设备，未扫描用户手机。

| 环境 | 构建及产物 | 实际运行 |
| --- | --- | --- |
| macOS ARM64 | 类型检查、构建、Lint、临时签名校验和 DMG 校验通过 | 118 项单元测试、36 项模拟 ADB 回归、桌面冒烟、规则中心和报告导出通过 |
| Linux ARM64 | Debian 12 隔离容器安装锁定依赖，类型检查、构建、Lint、AppImage 打包和解包验证通过 | Xvfb 下运行打包版，118 项单元测试、36 项模拟 ADB 回归、桌面冒烟、规则中心和报告导出通过。另运行了 AppImage 解包后的程序，未验证桌面直接挂载 |
| Windows x64 | macOS 交叉构建 NSIS，解出内层应用，PE 架构正确，程序与 app.asar 和打包前一致 | 未在 Windows 原生环境安装或启动。未验证设备驱动、ADB 实机、卸载与升级 |

通过[资源检查](../tests/apkDistribution.mjs)核对三个平台的 apps.dex、Android 许可、规则目录、主进程、预加载、界面和两个分析 Worker。三个平台均解析出 2,957 条 SDK 规则、52 条加固规则和 150 条安全特征。已修复 [Windows 保留名](https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file)问题，导出文件名首段为 CON、NUL、COM1 等名称时增加下划线，同时保留文件名长度限制。

未验证 macOS Intel、Linux x64、Windows ARM64。macOS 未做正式发行签名和公证，Windows 未签名。已有 licia 直接 eval 构建提示。AppImage 构建另提示应用窗口和桌面入口关联可能受 desktopName 配置影响。

### Windows 原生复测

在准备好 Windows x64 测试机和当前工作树后，用 PowerShell 执行。窗口测试使用临时用户目录。可另设 HITOOLS_APK_SAMPLE 指向本地 APK，以覆盖报告导出。

```powershell
npm ci
npm test
npm run build
npx --no-install electron-builder --win --x64 --dir --publish never
node --experimental-strip-types tests/apkDistribution.mjs release/win-unpacked/resources
$env:HITOOLS_EXECUTABLE = (Resolve-Path 'release/win-unpacked/HiTools Electron.exe').Path
node tests/apkCenter.mjs
node tests/smoke.mjs
```

最后需要在隔离的 Windows 测试机上验证 NSIS 安装、含中文和空格的路径、adb.exe 选择、拆分包导出、扫描取消和卸载。模拟 ADB 集成测试依赖 POSIX shell，不能直接算作 Windows 原生覆盖。
