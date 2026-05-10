# Codex Chrome 插件 Windows 增强修复版

这是一个面向 Windows 的 Codex Chrome 插件修复包。

它基于社区公开修复思路做了增强，目标只有一个：

**让 `@chrome` 在 Windows 上重新稳定可用。**

## 适用问题

适用于这类情况：

- Chrome 扩展已经安装并启用
- Native Messaging Host 看起来正常
- `@chrome` 有时可见，有时不可见
- 标准 `browser-client.mjs` 在 Windows 上卡住、超时，或会话不稳定
- 新线程里 `@chrome` 一开始就走偏，没有真正进入 Chrome 控制链路

## 这个增强版做了什么

相比基础修复版，这个增强版主要做了这些事：

- 提供一个本地 fallback 客户端：
  `scripts/browser-client-net-direct.mjs`
- 让 Chrome 技能优先走本地 Windows named pipe 路径
- 减少对有问题的官方中间层依赖
- 提高已打开标签页与新标签页的稳定性
- 改善 Windows 下的会话切换与自动重连表现
- 对常见的 `Debugger is not attached` / `Detached while handling command` 做自动重试

## 当前修复目标

这个仓库关注的是：

- 修复 Windows 上 `@chrome` 不稳定
- 修复 Chrome 插件连接卡住
- 修复新线程里 `@chrome` 走偏
- 修复会话切换后控制失效

这个仓库**不主打**数据抓取、爬虫或自动绕过风控。

## 主要文件

- `scripts/apply-fix.ps1`
- `scripts/verify.ps1`
- `scripts/browser-client-net-direct.mjs`

## 安装方式

双击运行：

```text
scripts\apply-fix.cmd
```

然后重启 Codex / Codex++。

再双击运行：

```text
scripts\verify.cmd
```

## 验证方式

修复后，在新线程中测试：

```text
@chrome 列出当前打开的标签页
```

```text
@chrome 打开一个新标签页，访问 https://www.baidu.com/ ，告诉我页面标题
```

```text
@chrome 切到一个已打开的 Chrome 标签页，告诉我当前页面 URL
```

如果这些动作可以稳定执行，说明修复已经基本生效。

## 注意事项

- 本仓库不分发 OpenAI / Codex 的专有插件二进制文件
- 它只修补用户自己机器上已经安装好的本地插件
- 这是 Windows 环境下的增强型社区修复方案，不是官方补丁
- Codex 更新后如果覆盖本地插件缓存，可能需要重新运行修复脚本

## 英文说明

英文版请看：

[README.md](README.md)
