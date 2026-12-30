# 书桌 desk

本地全文知识库：导入 TXT、Markdown、DOCX、EPUB 和可提取文字的 PDF（ZIP/DOCX/EPUB 本地解析，简单 PDF 文本流解析），按段落/页码分块，搜索返回文件、定位与摘录。数据保存在 data/desk.json，最多 200 个文档、单文件 8MB、总字数 800 万字符；全部本地处理，不做 OCR 和向量检索，扫描版 PDF 或特殊字体 PDF 可能提取失败。工具：desk_search / desk_list / desk_read / desk_index_text / desk_remove；页面 /plugins/desk/。

## 安装与使用

把发行包 .wlpkg.gz 通过 WhaleLife 控制台的插件管理安装并启用，打开左侧导航里的「书桌」页面即可。本插件只使用 WhaleLife 公开契约（ctx.tools / ctx.web / ctx.config），不直接读写主干或其他插件数据。

## 测试

单元测试位于 tests/，使用：

```powershell
& 'C:\dafeiyu\tools\node24\node.exe' --test tests\model.test.ts
```

