# 本地依赖与测试资料

vendor/ 下包含以下 npm 发行包中的浏览器资源，许可证与各包一起保留。

marked 15.0.12、marked-highlight 2.2.4、marked-alert 2.1.2、marked-footnote 1.4.0、DOMPurify 3.4.16、Mermaid 10.9.8、github-markdown-css 5.5.0、@fortawesome/fontawesome-free 6.4.0、@highlightjs/cdn-assets 11.9.0、MathJax 3.2.2。

核对日期为 2026-12-22。用 npm 注册表对应版本的 dist.integrity 核对下载包，再逐文件核对脚本、样式和字体。部分许可证文件由上游项目另行补充。升级时复测两个站点，再生成离线清单。

tests/spec.json 是 John MacFarlane 的 [CommonMark Spec 0.31.2 测试集](https://spec.commonmark.org/0.31.2/spec.json)，原样分发，遵循 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)。[规范与许可说明](https://spec.commonmark.org/0.31.2/)。
