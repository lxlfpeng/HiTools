# Image compression Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 本地批量处理 PNG、JPEG、WebP，预览并无覆盖导出。

**Architecture:** 主进程按 ID 调度串行工作线程并保存临时结果。React 页面通过 preload 订阅状态变化，只为选中项解码预览。

**Tech Stack:** Electron、TypeScript、React、sharp、node:test、Playwright。

**Spec:** ../specs/2026-12-22-image-compression-design.md

## Global Constraints

单图 64 MiB，6400 万像素，保持格式与显示尺寸。默认 PNG 无损，JPEG 82，WebP 无损。保护原文件，跳过无收益和不支持的文件。兼容 macOS 两种架构与 Windows、Linux x64。

## Review Focus

- 全透明像素中隐藏的颜色值保持不变。
- 动画和 .9.png 不得降为普通静态图片。
- 相同名称并发导出不得覆盖已有文件。
- 切换设置与清空后不得展示旧任务结果。
- 单张损坏文件不得阻塞随后正常的图片。

---

### Task 1: 压缩引擎

- [x] 在 tests/imageCompression.test.mjs 验证 PNG 解码 RGBA 相等、透明渐变、减色、方向、GPS、动画、.9.png、WebP 与无收益跳过。运行 node --experimental-strip-types --test tests/imageCompression.test.mjs 确认缺少引擎。
- [x] 在 package.json 和锁文件中添加 sharp，在 src/shared/compression.ts 定义 Settings 与结果，在 src/main/compression/encode.ts 实现 encode(input: Buffer, name: string, settings: CompressionSettings)，对 PNG 比较滤波候选与减色结果。
- [x] 重跑单测通过，检查 electron-builder.yml 的原生依赖解包和发布架构。

### Task 2: 任务与导出

- [x] 在 tests/imageCompression.test.mjs 添加 publish(source: string, target: string): Promise<string> 同名并发和失败测试，先确认失败。
- [x] 在 src/main/compression/ 下添加 publish.ts、worker.ts、ipc.ts，注册 installCompression(getWindow) 及独立线程入口，在 src/main/index.ts、src/shared/settings.ts 和 src/preload/index.ts 接入。每次重算失效旧结果，清空释放磁盘数据。
- [x] 重跑单测确认原文件与副本均完好，用 npm run build 检查线程入口。

### Task 3: 页面和交付检查

- [x] 新增 tests/compressionWindow.mjs，验证混合队列、切换设置、粘贴、拖放、重试、取消与导出，确认初始缺少入口。
- [x] 在 src/renderer/src/features/image-compress/ 实现页面与样式，修改 catalog.ts、App.tsx 和菜单，增加 README 用法。
- [x] 运行 npm run test:compression、npm test、npm run lint、node tests/exifWindow.mjs，检查小窗口深色、50 张混合处理及当前平台打包版。记录其他系统尚需的验证。保留工作区既有的未提交修改。

## 实测记录

- Apple 芯片 Mac 上通过类型检查、构建、ESLint、252 项单元测试、EXIF 窗口回归和应用冒烟测试。打包版通过本地签名校验和压缩窗口测试，未做 Apple 公证。
- 50 项混合队列由 3 个样本循环组成，包含 512 × 512 的 PNG 和 WebP、320 × 200 的 JPEG。打包版处理用时 4.18 秒，以 250 毫秒间隔采样，Electron 各进程工作集之和的峰值约为 816 MiB。该数值包含应用本身和共享内存，不能解读为压缩引擎独占的内存。保留串行处理。
- 使用项目的透明图标 hitools.png 实测，原图 298740 字节，无损结果 218315 字节，减色结果 55032 字节。体积变化与原始编码和画面有关。
- 另测导入中清空、损坏文件重试、无效导出目录后重试、重名保护及不支持硬链接的文件系统（模拟）。对 sRGB、Display P3 配置的 PNG 验证 ICC 数据与像素值，遇到无法保留的特殊原色配置会跳过。
- Windows x64、Linux x64 和 macOS Intel 的打包运行仍需在对应系统验证。
