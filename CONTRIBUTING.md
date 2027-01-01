# 如何为 Figure Atlas 做贡献

- **想加一张图？** 先[查重](https://whyonearthlab.github.io/FigureAtlas/credits.html)，再[推荐图件](https://github.com/WhyOnEarthLab/FigureAtlas/issues/new)。提供来源和图号即可开始，不必先学 Git。
- **想改网站或文档？** 从上游 `main` 开独立分支，改动后本地验证，再向 `WhyOnEarthLab/FigureAtlas:main` 提交 Pull Request（PR）。

## 一、推荐新图或更新已有图

### 投稿人：提交图件信息

先用 DOI 和原文图号查重。同一篇论文可能收录了多张图；如果只是已有图的某个面板漏标，请提供图页 ID 和面板字母，不必重复投稿。

在 [Issues](https://github.com/WhyOnEarthLab/FigureAtlas/issues) 搜索已有讨论。新建议可以用标题 `[推荐图件] 期刊 / 年份 / Fig. 编号 / 图型`，复制下面的内容填写。未知项写“待核实”。

```text
论文或报告：标题、作者、期刊或机构、年份
来源：DOI 或正式发布页；原图或补充材料所在页
定位：主图 / Extended Data / 补充图 / 报告图，具体图号、页码、面板
图题：英文图题或原图注所在位置
推荐理由：想展示的画法；如 a–b 为箱线图，c 为风玫瑰图
使用条件：许可名称、公开依据链接、需单独署名的面板或第三方素材
绘图代码（可选）：作者仓库或脚本链接；对应哪一幅图、哪些面板，还是仅论文级线索
```

**纠错、补充代码或申请移除**时，给出图页 ID、DOI、原文链接、当前内容和建议更正。涉及署名、许可或移除请走 Issue。请先读[版权说明](NOTICE.md)，不要上传无权分发的图件、论文全文或私人证明材料。许可不明时只给公开链接。

### 维护者或已获授权的贡献者：一张图要同步哪些地方？

仓库保存的是**生成后的静态站点**，不含生成图库的源数据和完整工具。只把 JPG 放进 `docs/media/` 不会生成检索记录。新图先与维护者确认收录和唯一 ID；替换旧图时保留原 ID 和已有链接。

- **没有生成工具**：把材料补充到 Issue 中，请维护者从源数据导入。不要手改压缩后的程序包。
- **已有授权和生成工具**：从源数据更新记录、生成各尺寸图片和页面，按下表逐项核对，再按第二节提交一个包含完整改动的 PR，关联投稿 Issue。

以已收录的 [`P545_F05`](https://whyonearthlab.github.io/FigureAtlas/index.html#P545_F05) 为例：它是 *Water Resources Research* 2026 年论文 [10.1029/2026WR044134](https://doi.org/10.1029/2026WR044134) 的 Fig. 5。下表是这张图的实际路径，不是给新图照抄的编号。

| 改动位置 | 需要同步的内容 |
| --- | --- |
| `docs/media/P545_F05.jpg` | 完整原图。按实际格式保留后缀，不要把单个面板当作整图。 |
| `docs/media/thumb/P545_F05.jpg` | 与原图一致的等比例缩略图。替换原图时也要更新预览。 |
| `docs/mobile/P545_F05.3b03ec21bcba.webp` | 移动预览。文件名中的 `3b03ec21bcba` 取自 WebP 文件 SHA-256 的前 12 位（小写）。内容变了，文件名和引用也要一起变。 |
| `docs/lite/01.html` 中的 `<article id="P545_F05">` | 简版的内嵌预览、替代文字、期刊、年份、图号、图题，以及高清图、原文、署名三个链接。其他图可能在别页。 |
| `docs/credits.html` 中的同 ID 条目 | 论文标题、作者顺序、出处、年份、DOI、原文、许可与例外声明、返回图库的链接。这里写的是论文标题，不是图题。 |
| `docs/index.html` 引用的 `docs/assets/atlas.*.js` | 通过生成流程同步主站检索数据、图注、图型与面板、图片路径、代码入口和布局信息。更新资源时同步文件名、引用及完整性校验值，不要关闭安全校验。 |

可用 `git grep -l -F P545_F05 -- docs/lite docs/credits.html` 定位记录。若图件也出现在首页加载时的预览中，请同步更新 `docs/index.html` 中的预览及相应资源。增删图页还要核对简版分页及导航、首页统计和中英文 README 中的数字。**图页数、图数和不同 DOI 的数量要分别统计**，同一张图可能占两页。

## 二、开发者如何提交 PR

| 想改什么 | 从哪里入手 |
| --- | --- |
| 使用说明、翻译、示例 | `README.md`、`README.en.md`，涉及同一事实时同步两种语言。 |
| 简版卡片、链接或分页 | 在 `docs/lite/` 中按 ID 定位。修复失效链接时改对应的 `href`，并检查相邻页和署名页。 |
| 首页和样式 | `docs/index.html` 是入口。按它实际引用的 `docs/assets/atlas-ui.*.css` 定位样式，不要按文件名猜版本。涉及原有程序和界面的改动先确认授权。 |
| 检索、筛选、取色或布局导出 | 在 Issue 写明可复现的图号、操作、预期和实际结果。仓库不含完整开发源码；先与维护者确认修改范围、源码和生成方式。 |

### 1. 从最新上游创建分支

先在 [GitHub](https://github.com/WhyOnEarthLab/FigureAtlas) 上 Fork 本仓库。下面用修复简版链接举例，把 `YOUR_USERNAME` 换成自己的用户名。已有本地副本和 `upstream` 时，从 `git fetch` 开始。

```bash
git clone https://github.com/YOUR_USERNAME/FigureAtlas.git
cd FigureAtlas
git remote add upstream https://github.com/WhyOnEarthLab/FigureAtlas.git
git fetch upstream
git switch --no-track -c fix/lite-link upstream/main
```

### 2. 修改并验证

只改文档时预览 Markdown，逐一检查链接。改动站点时，在仓库根目录启动本地服务：

```bash
python -m http.server 8000 --bind 127.0.0.1 --directory docs
```

打开 `http://127.0.0.1:8000/`（部分系统改用 `python3`）。按改动范围核对，以下以 `P545_F05` 为例：

- [ ] 搜索 `P545_F05`，确认只命中一条；打开 `/index.html#P545_F05`，检查高清图、图号和图注。
- [ ] 打开 `/lite/01.html#P545_F05`，逐个点开高清原图、论文原文和署名链接。禁用 JavaScript 后，简版仍应可读。
- [ ] 在 `/credits.html#P545_F05` 核对作者、DOI 和许可，点击“在图库查看整图”能回到同一张图。
- [ ] 涉及交互时，用桌面和手机宽度复测。若改了“借用布局”，试导出 SVG、PPTX 和 Matplotlib 布局。

若当前分支有 `BUILD.md` 和 `.github/workflows/site.yml`，按该分支的说明运行校验和构建。提交 PR 后，在 **Checks** 查看自动检查结果；若显示等待批准，请等维护者批准运行。没有这些文件时，请在 PR 中写明手动验证结果。静态构建只打包已有站点，不会自动生成新图条目，也不等于上线。

### 3. 只提交相关文件

如果启动了本地服务，用 `Ctrl+C` 停止。假设你修复了简版第 1 页的论文链接，在仓库根目录执行以下命令。其他改动请替换文件路径、分支名和提交说明。

```bash
git add -- docs/lite/01.html
git diff --cached --check
git diff --cached --stat
git commit -m "fix: correct the paper link on the first lite page"
git push -u origin fix/lite-link
```

在 GitHub 选择 **Compare & pull request**：目标是 `WhyOnEarthLab/FigureAtlas:main`，来源是自己 fork 的 `fix/lite-link`。不要提交 `dist/`、临时文件或与本次改动无关的图片。PR 描述可以直接套用：

```text
改动原因 / 关联 Issue：
涉及的图页 ID、页面或文件：
改动前 → 改动后：
验证步骤、结果和未测试的部分：
来源与授权依据（如涉及新图、代码或第三方素材）：
```

收到审阅意见后，继续向同一分支提交并推送，原 PR 会更新，无需再开一个 PR。
