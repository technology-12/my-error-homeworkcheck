# Mac 版构建和验证

在仓库根目录执行。构建需要 Xcode Command Line Tools 和同仓库的 desktop/mac.m。发行包写入 team-release/知库-v1.1。仅使用本机 ad hoc 签名，未做 Apple 开发者签名或公证。

## 构建缓存

本机 .runtime/zk 已有下列构建输入，不随 Git 分发。更换 Python 或依赖时使用干净的构建缓存，避免复用旧 portable-* 和架构目录。

- Python.org 3.12.10 macos11 universal2 安装包，SHA-256 为 `8373e58da4ea146b3eb1c1f9834f19a319440b6b679b06050b1f9ee3237aa8e4`。在缓存目录用 `pkgutil --expand-full python.pkg expanded` 解包，无需系统安装。
- deps-arm64 和 deps-x86_64 由以下命令分别生成。将 ARCH 换成对应架构。
- model 目录保存 onnx-community/bge-small-zh-v1.5-ONNX 的 18e2da99700c49ed48c0a0e3683da39348fbbb36 版本中的 tokenizer.json、onnx/model.onnx 和 onnx/model.onnx_data。meta.json 为该 revision 的 Hugging Face API 元数据（blobs=true），BGE-LICENSE 为 FlagOpen/FlagEmbedding 的 MIT 许可。

```sh
python3 -m pip install --target .runtime/zk/deps-ARCH --only-binary=:all: --platform macosx_14_0_ARCH --python-version 3.12 --implementation cp --abi cp312 --no-deps Pillow==13.0.0 pypdfium2==5.15.2 python-docx==1.2.0 openpyxl==3.1.5 et_xmlfile==2.0.0 lxml==6.2.1 typing_extensions==4.16.0 numpy==1.26.4 onnxruntime==1.19.2 tokenizers==0.21.4 packaging==26.4 protobuf==7.37.1 flatbuffers==26.12.11 pillow-heif==1.9.0
python3 rag-builder/mac/build.py arm64 --zip
python3 rag-builder/mac/build.py x86_64 --zip
```

## 在相应架构上验收

```sh
res=".runtime/zk/arm64/知库/知库.app/Contents/Resources"
"$res/runtime/bin/python3.12" -I -B rag-builder/mac/smoke.py "$res"
```

Intel 将 arm64 替换为 x86_64。测试只使用临时题库，覆盖苹果系统 OCR、文档读取、重新打开数据库、混合检索、纯语义命中、关键词回退和重新建索引。
