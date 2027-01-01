# 静态构建与验证 · Static builds and checks

**输入：** 仓库完整工作副本中的 `docs/` 和根目录的 `NOTICE.md`。**输出：** 可托管在站点根目录或 `/FigureAtlas/` 等子路径的 `dist/`。这里打包的是**已经生成的网站快照**，不重新编译未公开的原始程序，不修改图片，也不更改现有 Pages 部署方式。

## 本地运行 · Run locally

在仓库根目录使用 Node.js 24。校验与构建只需标准库；浏览器测试还需本机已安装 Chrome 或 Chromium。无需 `npm install`，无需外部服务。

```sh
node --test tests/*.test.mjs
node scripts/check-site.mjs docs
node scripts/build.mjs
node scripts/check-site.mjs dist
node scripts/smoke.mjs dist
```

Run the commands above from the root of a **full checkout** including `docs/media/` and `docs/mobile/`. Set `CHROME_BIN` to the Chrome/Chromium executable if it is not found automatically. The static checks run against both the input and the built site. To collect repeatable browser measurements, run `node scripts/smoke.mjs dist --bench=5` on each revision with the same Chrome version, machine and throttling; compare the reported samples, not different runners. To preview the build, mount `dist/` at the desired path in a static HTTP server, without an SPA fallback that could mask missing files.

`dist/` is generated output, not a place to edit or store work. The build stages files in a temporary directory before swapping in the result. The stamp `.figureatlas-build` identifies a generated directory **by its path list, not file contents**. Files edited in place under the same name will be overwritten; an unrecognized output directory or one with additional local paths is not replaced. Move such a directory aside before building. Do not run two builds in the same checkout at once.

The build copies all files under `docs/` byte-for-byte at the same relative paths, including credits and the hidden Pages marker `.nojekyll`. The separate root `NOTICE.md` is included alongside the built site: only its Markdown link targets `docs/credits.html` are adjusted to `credits.html` for that location; the original notice and all legal wording stay unchanged. Output timestamps and POSIX permissions are normalized. Symlinks and unexpected hidden inputs are rejected. Distribution is subject to [the rights notice](NOTICE.md) and the per-figure terms.

## GitHub Actions · 获取构建包

[Site CI and build](.github/workflows/site.yml) runs the checks and build for pull requests, pushes to the upstream default branch, branch pushes on forks, and manual runs. It **does not deploy** the site, change Pages settings, or publish a release.

默认分支推送或手动运行成功后，从 **Actions → Site CI and build → 对应运行 → Artifacts** 下载 `FigureAtlas-site-<commit SHA>`，有效期 3 天。PR 和 fork 的普通功能分支推送同样构建并测试，但不上传这份较大的图库。归档保留 `.nojekyll` 和 `NOTICE.md`，不含本地构建标记 `.figureatlas-build`。

After a successful default-branch push or manual run, download the artifact from the run summary within three days and unpack it as a static site. PRs and non-default branch pushes do not upload the gallery.
