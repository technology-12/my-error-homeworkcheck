# 知库 Windows x64 团队版

此版与 Mac 版共用服务入口、资料解析、SQLite、BGE 模型和网页。原单文件 RC1 保留为历史版本。新版是免安装文件夹，启动器与内置运行时需要一起解压。使用前给旧题库做备份并退出 RC1，避免两个进程同时处理同一队列。

## 构建

在仓库根目录运行 `python3 rag-builder/windows/build.py`。本机使用 Zig 0.13.0 交叉编译 Windows GUI。模型和构建工具在 .runtime 下，不参与 Git 提交。运行脚本需要以下缓存。

- .runtime/compiler/ziglang/zig 和 .runtime/zk 中的 model、BGE-LICENSE，模型来源见 Mac 版构建说明。
- .runtime/zk/windows 下的 python.zip、sig.json，分别取自 Python 官方 3.12.10 的 python-3.12.10-embed-amd64.zip 及其 .sigstore 摘要。源码目录中的 sample.png 为自检使用的中文印刷体浮力练习题。
- 在干净目录准备 Windows 原生依赖，避免混入其他平台文件。

```sh
python3 -m pip install --target .runtime/zk/windows/deps --platform win_amd64 --implementation cp --python-version 3.12 --abi cp312 --only-binary=:all: --no-deps Pillow==13.0.0 pypdfium2==5.15.2 python-docx==1.2.0 openpyxl==3.1.5 et_xmlfile==2.0.0 lxml==6.2.1 typing_extensions==4.16.0 numpy==1.26.4 onnxruntime==1.20.1 tokenizers==0.21.4 packaging==26.4 protobuf==7.37.1 flatbuffers==26.12.11 pillow-heif==1.9.0 msvc-runtime==14.51.36231 rapidocr-onnxruntime==1.4.4 opencv-python-headless==4.10.0.84 pyclipper==1.4.0 shapely==2.2.0 pyyaml==6.0.5 six==1.17.0 tqdm==4.70.2 colorama==0.4.6
```

## 验收范围

已在 Mac 上用相同的 OCR 权重、题库代码和 BGE 模型执行自检。已静态检查 Windows x64 文件及导入库。未运行 Windows 原生二进制。首轮在 Windows 10/11 x64 解压后运行「运行自检.cmd」，确认四项检查成功，再实际双击启动、重复打开、退出重启并与错题本同时使用。精简版 Windows 若缺少媒体组件，OpenCV 可能无法加载。自动 OCR 将尝试 Windows OCR，中文识别需要相应系统语言包。高级公式识别仍需独立的 Python 3.12 环境与模型下载。
