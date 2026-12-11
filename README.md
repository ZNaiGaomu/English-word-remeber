# English-word-remeber（词源工坊 · RootCraft）

> **100% 纯代码、零 AI 额度消耗、可完全离线运行的英语派生词自动剖析、国际音标拆拼与间隔记忆工作台。**

[![Zero AI](https://img.shields.io/badge/Engine-100%25%20Pure%20Code%20%7C%20Zero%20AI-f59e0b)](./data)
[![Frontend](https://img.shields.io/badge/Frontend-React%2019%20%2B%20TypeScript%20%2B%20Tailwind%20v4-3b82f6)](./web)
[![Dual Engine](https://img.shields.io/badge/Dual%20Engine-TS%20%E2%86%94%20Python%20100%25%20Parity-10b981)](./engine-py)
[![License: MIT](https://img.shields.io/badge/License-MIT-stone)](./LICENSE)

**English-word-remeber** 是一套面向四六级、考研、雅思、托福、GRE 及任意自定义英语词表的本地优先（Local-First）智能记忆系统。上传任意两列 `.xlsx` / `.csv` / `.tsv`（第 1 列单词，第 2 列中文释义），即可在浏览器端或本地命令行中毫秒级完成**五级构词剖析、词族归类、44 国际音标逐音素点读、SM-2 间隔重复复习、双向链接笔记本**，并一键导出**单文件离线 HTML** 或 **3 工作表剖析 Excel（`.xlsx`）**。

---

## 核心特性

### 1. 五级纯代码构词剖析引擎（零 AI 费用 · 双引擎 100% 逐词一致）
内置共享词素知识库（`data/*.json`：**67 组前缀**含辅音同化与拉丁 `s-` 缩合规则、**261 组拉丁/希腊词根**、**50 组带词性约束的后缀**、**2,054 个基础自由词基**、**3,497 词 IPA 音标词典**与多层防伪拆护栏），由 TypeScript 与 Python 双引擎确定性运行，将任意词表精准拆分为 5 个清晰层级：

| 层级 | 构词类型 | 积木视觉标识 | 示例 |
| :--- | :--- | :--- | :--- |
| **L1** | **完全词根派生 / 双词根组合** | `蓝:前缀` + `金:词根` (+ `金:词根`) + `绿:后缀` | `predict`、`anniversary`、`verdict`、`participate` |
| **L2** | **词缀 + 单词** | `蓝:前缀` + `紫:独立词基` + `绿:后缀` | `remind (re+mind)`、`imprison (im+prison)`、`allowance (allow+ance)` |
| **L3** | **双词复合** | `紫:实词` + `紫:实词` | `milestone`、`lawsuit`、`outbreak` |
| **L4** | **含词缀提示（半透明）** | `蓝:前缀` + `灰:词干(整体记)` + `绿:后缀` | `irritable (irrit+-able)`、`vegetation (veget+-ation)`、`catastrophe (cata-+strophe)` |
| **L5** | **原生独立词** | 音标拆读 + 形近易混词对比 | `bald`、`bold`、`swamp`、`flaw` |

> 坚持**宁缺毋滥、诚实标注**：能全拆的进透明词族；仅能高把握识别前后缀的放入 L4 亮出词缀线索并用灰色虚线标出词干，绝不生造假词根；同时兼容**无 `n./v./adj.` 词性标记的极简两列词表**。

### 2. 全链路学习模块
- **44 国际音标工坊**：44 个英语音标逐个发声、口型要领、12 组易混音标对比实验室、15 题听音辨音快测；全站任意单词均支持**点击音标积木逐音素发声 + 慢速拼读合成**。
- **词素专学库 & 探索面包屑**：按前缀 / 词根 / 后缀分类精讲与闪卡自测；点击任意词素或关联词深入探索时，顶部自动维护**探索路径面包屑 + 跨栏目原位返回锚点**，多层跳转永不迷路。
- **派生词分组记忆**：支持「核心词根族 / 词缀+单词 / 透明合成词 / 单根精拆」标签切换，提供**精讲卡片 / 对比矩阵 / 派生树**三视图、整族一键连读与 `US / UK` 口音快速切换。
- **其他独立词专区**：20 词微型分组、**含词缀提示按前后缀聚合刷词**、LCS 算法形近易混词差异标红对比、沉浸式左右滑闪卡（支持撤销误评）。
- **学习笔记本联动中心**：专题笔记支持 `[[word]]` 与 `/phoneme/` 双向词卡跳转、自动汇总全站单词助记与 SRS 顽固错词、串联造句工坊（支持整段朗读）与 Markdown 讲义导出。
- **间隔复习与主动测验**：SM-2 间隔复习闪卡、同源词族辨析四选一、词素含义速测、听音拼写听写；全模式支持双向回看、撤销改评、手势左右滑与键盘快捷键（按 `?` 查看）。
- **双端适配与暗夜模式**：桌面端侧栏 + 移动端 5 格零溢出底部导航栏 + 上拉工具抽屉，内置纸感浅色与曜石暗夜双主题。

### 3. 本地优先与零依赖导出
- **浏览器端直导 3 表剖析 `.xlsx`**：内置 `fflate` 纯 JS OpenXML 生成器，上传任意两列词表即可直接下载含「派生词分组 / 其他独立词 / 词素专学库」的 Excel 文件。
- **一键打包单文件离线 HTML**：将整本词书打包成单个 `.html` 文件（可勾选**附带当前背词进度与笔记本**），发到手机或新电脑双击离线即可无缝续背。
- **多词书持久化 & 进度备份**：IndexedDB 本地管理多本词书，支持 v2 统一进度 JSON 导出与恢复。

---

## 系统架构

```mermaid
flowchart LR
  KB["data/*.json\n共享词素库 + IPA词典 + 防伪拆规则"]
  KB --> TS["web/src/engine/\nTypeScript 浏览器端引擎"]
  KB --> PY["engine-py/\nPython CLI 批处理引擎"]

  XLSX["任意两列词表\n.xlsx / .csv / .tsv"] --> TS
  XLSX --> PY

  TS --> WEB["静态 Web 应用\nweb/dist"]
  TS --> BROWSER_OUT["浏览器端一键导出\n离线单文件 HTML / 3表 .xlsx"]
  PY --> CLI_OUT["命令行构建产物\n离线单文件 HTML / 3表 .xlsx / JSON"]
```

---

## 目录结构

```text
English-word-remeber/
├── data/                         # 共享静态知识库（TS 与 Python 100% 共用）
│   ├── prefixes.json             # 67 组前缀及辅音同化规则
│   ├── roots.json                # 261 组拉丁/希腊词根
│   ├── suffixes.json             # 50 组后缀及词性兼容约束
│   ├── base_lexicon.json         # 2,054 个常见基础自由词
│   ├── anti_false_positive.json  # 防伪拆黑名单与 v3 共享规则
│   ├── phonemes.json             # 44 国际音标知识库与易混对
│   └── ipa_dict.json             # 3,497 词离线 IPA 音标词典
├── web/                          # React 19 + TypeScript + Vite + Tailwind v4 前端
│   ├── src/engine/               # 纯代码构词引擎、音标解析、Excel 解析与 3 表导出
│   ├── src/components/           # 概览、音标、词素、派生词、独立词、笔记本、测验、导入导出
│   ├── src/store/                # IndexedDB 多词书、SM-2 SRS、笔记备份与探索栈
│   └── public/                   # 内置示范词书 JSON、安全响应头与 SPA 路由规则
├── engine-py/                    # 零依赖 Python 命令行分析与离线 HTML 打包器
├── tests/                        # Python 引擎、知识库完整性与打包器单元测试
├── input/                        # 内置两列示范词表（用于开箱演示与自动化一致性测试）
├── wrangler.jsonc                # Cloudflare Pages 部署配置模板
└── .github/workflows/            # GitHub Actions 自动测试与 GitHub Pages 部署流水线
```

---

## 快速开始

### 1. 本地运行 Web 应用

环境要求：**Node.js >= 20**（如需运行 Python CLI 与双引擎测试，另需 **Python >= 3.10**）。

```bash
git clone https://github.com/ZNaiGaomu/English-word-remeber.git
cd English-word-remeber/web

npm install
npm run dev
```

打开终端输出的地址（默认 `http://localhost:5173`）即可开始学习，并可在「导入与导出」页面拖入你自己的任意两列 `.xlsx` / `.csv` / `.tsv` 词表。

### 2. 构建生产静态站与离线单文件外壳

```bash
cd web
npm run build
```

构建完成后自动生成：
- `web/dist/`：可直接托管到 Cloudflare Pages / GitHub Pages / Vercel / Nginx 的静态网站（内含纯净离线打包外壳 `offline-shell.txt`）。
- `web/dist-single/index.html`：单文件离线模板（供 Python CLI 离线封装使用）。

### 3. Python CLI 命令行批量生成离线包（可选）

仅导出离线 HTML 无需安装任何第三方依赖；若同时导出 `.xlsx` 分表，请先安装 `xlsxwriter`：

```bash
pip install -r engine-py/requirements.txt

# 传入任意两列词表（第 1 列英文单词，第 2 列中文释义，有无表头自动识别）
python engine-py/rootcraft.py build "path/to/your-vocab.xlsx" \
  -o "output/my_vocab_studio.html" \
  --export-excel "output/my_vocab_split.xlsx"
```

---

## 自行部署指南（零敏感信息，开箱复用）

### 方式一：部署到 Cloudflare Pages

1. 登录你自己的 Cloudflare 账号并准备好 `CLOUDFLARE_ACCOUNT_ID` 与具有 Pages 写入权限的 `CLOUDFLARE_API_TOKEN`（通过环境变量注入，**切勿写入代码仓库**）。
2. 修改 `wrangler.jsonc` 中的 `"name"` 为你的项目名（或在命令中通过 `--project-name` 指定）：

```bash
cd web && npm install && npm run build
cd ..

# Linux / macOS
export CLOUDFLARE_ACCOUNT_ID="<your-cloudflare-account-id>"
export CLOUDFLARE_API_TOKEN="<your-cloudflare-api-token>"
npx wrangler pages deploy web/dist --project-name=your-vocab-app --branch=main

# Windows PowerShell
$env:CLOUDFLARE_ACCOUNT_ID="<your-cloudflare-account-id>"
$env:CLOUDFLARE_API_TOKEN="<your-cloudflare-api-token>"
npx wrangler pages deploy web/dist --project-name=your-vocab-app --branch=main
```

### 方式二：一键部署到 GitHub Pages

本仓库已内置完整的 CI/CD 工作流 [`.github/workflows/deploy-pages.yml`](./.github/workflows/deploy-pages.yml)：

1. Fork 或推送本仓库到你的 GitHub 账号；
2. 进入仓库 **Settings → Pages → Build and deployment → Source**，选择 **GitHub Actions**；
3. 推送到 `main` 分支或手动触发工作流，GitHub Actions 将自动运行全部双引擎测试并发布上线。

---

## 测试与质量保障

仓库包含完整的 Python 与 TypeScript 自动化测试，覆盖知识库完整性、防伪拆回归、1,771 词全量 **TS ↔ Python 100% 逐词一致性**、全词书彩色高亮对齐校验、浏览器端 3 表 `.xlsx` 生成与离线 HTML 防注入打包校验：

```bash
# TypeScript 单元测试 + 双引擎 100% 一致性校验 + 类型检查
cd web
npm test
npx tsc --noEmit

# Python 引擎、知识库与离线打包单元测试
cd ..
python -m unittest discover -s tests -v
```

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源，欢迎 Fork、二次开发与自定义词表部署。
