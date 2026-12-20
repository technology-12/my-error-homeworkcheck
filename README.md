# 家庭学习工具

| 工程 | 用途 | 开发启动方式 |
| --- | --- | --- |
| [output](output/README.md) | 解题有方，桌面错题本 | 进入目录运行 `node server.js` |
| [rag-builder](rag-builder/README.md) | 知库，家庭本地题库与检索 | Windows 运行 `start-windows.cmd` |
| [mobile](mobile/README.md) | 两款工具的手机网页 | 进入目录运行 `python preview.py` |

## 多端开发

首次运行 `git clone https://github.com/technology-12/my-error-homeworkcheck.git`。在工作目录中使用 `git pull --ff-only` 同步主分支，使用 `git switch -c feature/任务名` 创建开发分支。提交后运行 `git push -u origin HEAD` 并在 GitHub 创建合并请求。

每台设备单独配置可选的服务端环境变量 `DEEPSEEK_API_KEY` 和 `BRAVE_SEARCH_API_KEY`。题库、错题照片、用户备份与密钥均保留在各自设备，换机请使用应用内备份。提交前核对 `git diff --cached --stat`。

## 桌面独立版 1.1

解题有方使用 8765 端口，知库使用 8766 端口，可同时运行。Mac 源码用户可双击 [启动错题本.command](启动错题本.command)。错题本独立版的打包脚本位于 [desktop](desktop)，会把本机密钥复制到团队包中。请勿上传密钥或含密钥的压缩包。

知库内置 BGE 中文模型和 SQLite，支持离线检索。Mac 使用 Apple Vision，Windows 使用 RapidOCR 并保留系统 OCR 回退。参见 [Mac 构建说明](rag-builder/mac/README.md) 和 [Windows 构建说明](rag-builder/windows/README.md)。运行时、模型缓存与新版发行包保留在本地。

## 历史发布快照

- [错题本协作版](output/jieti-youfang.zip)
- [知库 Windows 发行包、源码、验证记录和用户手册](rag-builder/dist/1.1-rc1/)
- [知库产品设计](rag-builder/PRODUCT_DESIGN.pdf)
- [手机网页及桌面迁移更新包](Family-Mobile-Study.zip)

发布包是对应版本的快照。开发时请修改源码目录，手机网页升级时同步更新 `mobile/sw.js` 的缓存版本。
