# MixVoice 中英听写

[English](#mixvoice-for-deepseek-harness) · [Releases](https://github.com/loglixiaobu/dsh-mixvoice/releases) · MIT

在 DeepSeek Harness 输入框旁边听写。比如说「请用 Python 读取这个 CSV 文件，然后把结果上传到 GitHub」，如果只有 `CSV` 被听成了 `CV`，不用从头再说。停下后，在那一句点 **中英比对**，听一遍原声，选对的候选或直接改字，最后再插入草稿。

MixVoice 是独立的听写与校对插件，**不是新的语音模型**。它自己负责录音、分句、识别排队、术语整理和草稿保护，识别使用 DSH「语音输入」提供的服务。默认选主机本地的 SenseVoice，不跟随全局的自动选择，也不修改全局设置。

## 安装

1. 使用支持 `^0.4.0-rc.2` 的 DSH。已在 Windows 桌面版 `0.4.0-rc.2` 检查入口。到 **插件 → 语音输入** 启用原有服务，并先准备本地 SenseVoice 模型。准备模型可能需要下载；不要禁用这个依赖。
2. 下载本仓库的源码 ZIP 并解压，或克隆仓库。在 DSH 的 **插件 → 添加插件** 中选择包含 `package.json` 和 `cordis.patch.yml` 的目录。已含编译好的客户端，无需运行安装脚本。若按本地目录链接安装，请保留该目录。
3. 在会话输入框旁找到带波形的 **听写**，而不是原有的麦克风。点旁边的下拉箭头可以先检查引擎、语言和词表，不会打开麦克风。

## 第一次使用

- **开始和停止**：点「听写」或按 `Ctrl+Alt+M`（macOS 对应 `⌘⌥M`）。首次使用按系统提示授权，看到「正在听」再开口。再次点击或按快捷键停止。快捷键冲突时以按钮提示或 DSH 快捷键设置为准。
- **分句**：默认停顿约 0.68 秒出一句，也可改成 0.44 或 1.1 秒。不是逐字流式转写。长句按引擎上限切开，每段最多约 18 秒。单次录音最多 5 分钟，校对区最多保留 100 句。失焦、断麦或检测到连续 30 秒静音会停止录音。
- **校对**：逐句回听、编辑、删除或重识别。默认「中英混说」让模型自动判断语言。「中文优先」和「英文优先」是识别提示，不翻译。支持两种提示的本地引擎可在「中英比对」中给出两种读法，两者也可能完全相同。点选候选才替换文字，可恢复上一版；不会为比对自动调用云端。
- **遇到错误**：取消剩余识别会保留录音供重试。空白的失败片段需先补写、重试或删除。可切换引擎后只重识别某一句。想接着说，点「继续录音」。
- **插入**：点「插入草稿」，不会自动发送。若录音时草稿被修改，请重新放置光标，再点「插入当前光标处」。需要一段一行可在偏好里开启。插入、确认放弃、卸载会话界面或刷新页面都会清除临时听写内容，切换会话前请先插入。

### 常用词与个人词表

打开 **下拉箭头 → 词表与偏好**。每行写一个标准拼法，或者把经常听错的写法放在 `=>` 左侧：

```text
PyTorch
吉特哈布 => GitHub
深度求索助手 => DeepSeek 助手
```

这是识别后的本地文字修正，不会训练模型。匹配不区分英文大小写，长词优先，个人词可覆盖内置词，不连续套用替换。最多 128 条，每侧不超过 80 个字符，总计 6,000 个字符。保存时只重新整理未手改的句子。内置技术词和中英间距可关闭，个人词表仍然有效。`CV` 也是有效缩写，不建议无条件改为 `CSV`。

### 隐私和故障排查

- **主机本地**指运行 DSH 的机器。使用远程 DSH 时，音频会从浏览器传到该主机。只有选定云端并明确勾选后，才允许下一次录音的各个片段或一次单句重试发给该服务，可能收费。取消不能撤回已经发出的请求。引擎不可用时不自动转云端。
- 插件不保存录音文件和转写历史，不读取密钥，不自行连接识别网站。校对时的音频与文字暂存在页面内存；保存的偏好和词表在浏览器本地存储，勿在共享浏览器保存敏感词。插入后的文字由 DSH 按普通草稿处理。主机和云端各自的数据处理规则仍适用。
- **没有模型或服务**：检查 DSH「语音输入」是否启用并已准备模型，回到听写选项刷新引擎。**没有声音**：检查系统输入设备和麦克风权限；网页版需使用受信任的 HTTPS 或 localhost。说话太轻、强噪声和不间断长句可能影响切分及识别。

## MixVoice for DeepSeek Harness

Dictate Chinese, English or both in the DSH composer. If a technical term sounds wrong, replay just that phrase, compare two local language hints, or type the correction. **Insert into draft** never sends the message.

**Setup.** Use DSH `^0.4.0-rc.2` with **Plugins → Voice input** enabled. Prepare SenseVoice there first. Extract the source ZIP or clone this repository, then use **Plugins → Add plugin** to select the directory containing `package.json` and `cordis.patch.yml`. Keep a linked folder in place. The client is prebuilt. MixVoice supplies capture and review, not a new recognizer; it needs the stock speech service and does not change its defaults.

**Use.** Look for the waveform beside the composer. The arrow opens options without recording. Click **Dictate** or use `Ctrl+Alt+M` (`⌘⌥M` on macOS, subject to conflicts). Grant microphone permission and wait for **Listening**. Pause for captions; stop to review. Select automatic, Chinese or English recognition. On a bilingual host recognizer, **Compare ZH/EN** offers two readings of the same audio, not translations. They may agree. Nothing replaces your edit until you choose a result. You can restore the previous text. For a failed phrase, retry, type it or delete it. If the draft changed, place the cursor and confirm insertion again.

**Preferences.** Split after 0.44, 0.68 or 1.1 seconds. Toggle paragraph breaks and technical-term formatting. Add one spelling or `heard => wanted` per line. Literal, case-insensitive rules are applied to the transcript, longest first, without cascading (128 rules, 80 characters per side, 6,000 total). Personal entries override built-ins. They are not model training or prompts. Saving does not overwrite manual edits.

**Limits and data.** Captions are phrase-based, not word streaming. Up to 18 seconds per chunk, five minutes per recording and 100 phrases per review. Recording stops on focus loss, microphone disconnection or 30 seconds of detected silence. Use a supported desktop client, localhost or HTTPS. The default recognizer runs on the DSH host, which may be remote. No automatic cloud fallback. A cloud provider requires explicit permission per recording or single retry, may charge, and cannot recall audio already submitted. Local comparison never uses a cloud service. This plugin keeps review data in memory and stores saved settings and glossary in browser storage. Insert before switching sessions or refreshing. Once inserted, normal DSH draft handling applies.

## 开发与验证 / Development

Use Node.js 22.14+ or 24. No external build dependencies or install hooks. Edit `src/`, not the generated `client.js`.

```sh
npm run build
npm run check
npm pack --ignore-scripts
```

Tests cover audio framing and encoding, glossary behavior, provider checks, timeouts, cancellation, comparison and insertion. They do not open a microphone. Local smoke testing used synthetic Mandarin, English and mixed-language audio with Silero VAD and SenseVoiceSmall INT8. This is not an accuracy benchmark. Check the microphone, recognizer, focus-loss behavior and draft insertion on your device before relying on it.
