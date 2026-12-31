# MixVoice 中英听写

[English](#mixvoice-for-deepseek-harness) · [Releases](https://github.com/loglixiaobu/dsh-mixvoice/releases) · MIT

在 DeepSeek Harness 输入框旁边听写。比如说「请用 Python 读取这个 CSV 文件，然后把结果上传到 GitHub」，如果只有 `CSV` 被听成了 `CV`，不用从头再说。停下后，在那一句点 **中英比对**，听一遍原声，选对的候选或直接改字，最后再插入草稿。

**0.2.0 支持本地千问 Qwen3-ASR 1.7B**，适合英文和中英混说。新听写优先用已安装的千问，未安装时选本地 SenseVoice。MixVoice 通过 DSH「语音输入」注册和调用识别引擎，不修改 DSH 全局设置，不会自动切到云端。

## 安装

1. 使用 DSH `^0.4.0-rc.2`（在 Windows 桌面版 `0.4.0-rc.2` 验证）。到 **插件 → 语音输入** 启用原有服务。想用轻量引擎或备选引擎，就在那里准备 SenseVoice；仅用千问不需要先下载 SenseVoice。
2. 从 [Releases](https://github.com/loglixiaobu/dsh-mixvoice/releases) 下载并解压插件包或源码 ZIP，也可克隆仓库。在 DSH 的 **插件 → 添加插件** 中选择包含 `package.json` 和 `cordis.patch.yml` 的目录。已含编译好的客户端，不会自动下载模型。若链接本地目录安装，请保留该目录。
3. 在会话输入框旁找到带波形的 **听写**，而不是原有的麦克风。下拉箭头可以检查引擎、语言和词表，不会打开麦克风。

### 可选：安装千问（Windows x64 主机）

在**运行 DSH 的电脑**上安装 Node.js 22.14+ 或 24，确认系统有 `curl.exe`、`tar.exe`，建议预留 4 GB 磁盘空间。在解压后的插件目录打开终端，运行：

```sh
node scripts/setup-qwen.js
```

- 仅这一步会下载约 2.6 GB 的 [Qwen3-ASR 1.7B Q8_0 和音频投影模型](https://huggingface.co/ggml-org/Qwen3-ASR-1.7B-GGUF/tree/3b2c29585c2180452ccb14d3b6b58127f352400d) 及 [llama.cpp b13844 Vulkan](https://github.com/ggml-org/llama.cpp/releases/tag/b13844)。版本和 SHA-256 固定在 [资源清单](host/assets.js) 中。下载物不随插件分发，适用各自的许可。网络中断可重跑，脚本校验并复用已完成的文件，不覆盖校验失败的旧文件。
- 默认放在 `%USERPROFILE%\.mixvoice\models`，跨版本复用。若要放到插件所在盘，改用 `node scripts/setup-qwen.js --local`，写入插件目录下优先查找的 `.models`。更新或删除该目录前注意保留需要的模型。
- 先插入未保存的听写，再停用并重新启用 **MixVoice**，或重启 DSH。在 **听写 ▾ → 识别引擎** 确认显示「主机本地 · Qwen3-ASR 1.7B」。升级自 0.1.0 时也需要重新加载插件；只刷新引擎列表不会加载新代码。
- 第一句才校验并启动模型。优先使用 Vulkan 独显，空闲约 3 分钟后释放；再次使用需要重新加载。不同显卡、驱动和内存会影响速度及可用性。若设备不兼容或超时，停止录音、等队列结束或取消剩余识别，选已就绪的 **SenseVoice**，再点该句的 **重识别**。不会偷偷换引擎重传录音。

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
- 插件不保存录音文件和转写历史。千问由 DSH 主机启动，使用仅监听 `127.0.0.1` 随机端口的离线进程和临时访问凭证，无需云端密钥。校对时的音频与文字暂存在页面内存；保存的偏好和词表在浏览器本地存储，勿在共享浏览器保存敏感词。插入后的文字由 DSH 按普通草稿处理。主机和云端各自的数据处理规则仍适用。
- **没有模型或服务**：检查 DSH「语音输入」是否启用并已准备模型，回到听写选项刷新引擎。**没有声音**：检查系统输入设备和麦克风权限；网页版需使用受信任的 HTTPS 或 localhost。说话太轻、强噪声和不间断长句可能影响切分及识别。

## MixVoice for DeepSeek Harness

Dictate Chinese, English or both in the DSH composer. If a technical term sounds wrong, replay just that phrase, compare two local language hints, or type the correction. **Insert into draft** never sends the message.

**Setup.** Use DSH `^0.4.0-rc.2` with **Plugins → Voice input** enabled. Extract a release or clone this repository, then use **Plugins → Add plugin** to select the directory containing `package.json` and `cordis.patch.yml`. Keep a linked folder in place. The client is prebuilt. New takes prefer a ready local Qwen3-ASR 1.7B, otherwise local SenseVoice. Prepare SenseVoice in Voice input if you want the lightweight option. MixVoice does not change DSH's global selection.

**Optional Qwen setup (Windows x64 DSH host).** With Node.js 22.14+ or 24, system `curl.exe` and `tar.exe`, and about 4 GB free, run `node scripts/setup-qwen.js` in the extracted plugin folder. Only this manual step downloads the [pinned, SHA-256 checked assets](host/assets.js): Qwen3-ASR 1.7B Q8_0 with its audio projector and llama.cpp b13844 Vulkan (~2.6 GB total, separate licenses). The default is `%USERPROFILE%\.mixvoice\models`; `--local` uses the plugin's `.models` folder instead, checked first. Insert outstanding dictation, then disable and re-enable MixVoice or restart DSH. Check **Dictate ▾ → Recognizer**. The offline worker uses a random authenticated loopback port, prefers a discrete Vulkan GPU and exits after three idle minutes. The first phrase can take several seconds. If loading fails, stop, finish or cancel pending work, select a prepared SenseVoice and retry the same phrase without re-recording.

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

Tests cover audio framing, glossary behavior, provider selection, loopback transport, timeouts, cancellation, idle cleanup, comparison and insertion. They do not open a microphone or require the optional downloads. Check microphone audio, focus loss and draft insertion on your device.

### 本地对照 / Local comparison (0.2.0)

同一位说话人的 73 条公开英文朗读（1,150 词，约 8 分钟），**不是**用户麦克风实测或跨口音基准。千问在 35 条上错误更少，32 条持平，6 条更多。另测 6 条英文、4 条中英混说、2 条中文合成语音，归一化后千问 12 条匹配，SenseVoice 8 条匹配。例：`poll request on Gitthub` → `pull request on GitHub`。合成语音不计入英文词错率。

| 英文朗读 / English reading | 词错率 / WER | 整段匹配 / Exact clips | 热启动中位耗时 / Warm median |
| --- | ---: | ---: | ---: |
| SenseVoiceSmall INT8 + Silero, CPU | 90 / 1,150 (7.83%) | 23 / 73 | 234 ms |
| Qwen3-ASR 1.7B Q8_0, RTX 3060 Laptop 6 GB | 46 / 1,150 (4.00%) | 47 / 73 | 355–388 ms |

- **Samples:** [LibriSpeech dummy, clean/validation](https://huggingface.co/datasets/hf-internal-testing/librispeech_asr_dummy), all 73 clips, single reader 1272, median 5.6 s. This small sample does not predict other accents or microphone performance. Two clips exceeded the 18 s composer limit; this test passed whole clips to the recognizers, not through the microphone segmenter. On the other 71 clips, errors were 77 vs 37 over 1,039 words.
- **Scoring:** same mono PCM16 16 kHz WAVs, automatic language, raw transcripts before glossary. Lowercase, convert curly apostrophes to straight ones, extract `[a-z0-9]+(?:'[a-z0-9]+)*` words and individual Chinese characters, then sum per-clip word edit distances and divide by the total reference word count. The 12 synthetic checks were scored separately (8 vs 12 exact).
- **Timing:** local `sherpa-onnx-node` 1.13.8 with Silero VAD and SenseVoice (2 CPU threads) vs the DSH Qwen provider with Vulkan. Excludes capture, pause detection and UI. First Qwen request including file checks took 6.8–7.1 s. With flash attention disabled, Qwen returned identical text for all 85 clips in forward and reverse order on this device.
