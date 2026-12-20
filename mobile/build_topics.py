"""Build static concept embeddings from the desktop BGE ONNX model."""
import base64
import json
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

root = Path(__file__).resolve().parent
topics = json.loads((root.parent / "rag-builder/curriculum.json").read_text("utf8"))
for line in """
数学 分数运算 通分 分母 分子 约分 分数 几分之
数学 小数运算 小数点 小数乘法 小数除法
数学 百分数 折扣 打折 百分比 利率 现价 原价
数学 行程问题 追及 相遇 路程 行驶速度 相向而行
数学 面积与周长 长方形 正方形 平行四边形 周长 平方厘米
数学 勾股定理 直角三角形 斜边 直角边
数学 一元一次方程 移项 去括号 解方程
数学 二次函数 抛物线 顶点坐标 对称轴 开口方向
数学 一元二次方程 求根公式 根的判别式 韦达定理
物理 摩擦力 滑动摩擦 动摩擦因数 摩擦系数 接触面粗糙
物理 欧姆定律 电流 电压 电阻 串联电路 并联电路
物理 浮力 阿基米德原理 排开液体 浸没
物理 速度与运动 速率 平均速度 匀速直线运动 每秒行驶
化学 酸碱中和 中和反应 酸碱度 酚酞 石蕊
化学 质量守恒 化学方程式 配平 反应前后质量
生物 光合作用 叶绿体 叶绿素 光反应 暗反应
生物 细胞呼吸 线粒体 有氧呼吸 无氧呼吸
语文 阅读理解 中心思想 段落大意 修辞手法
英语 时态 一般过去时 过去式 现在完成时 现在进行时
""".strip().splitlines():
    subject, label, *terms = line.split()
    topics.insert(0, dict(subject=subject, label=label, terms=terms))

model = Path(sys.argv[1])
tokenizer = Tokenizer.from_file(str(model / "tokenizer.json"))
tokenizer.enable_padding()
session = ort.InferenceSession(str(model / "onnx/model.onnx"), providers=["CPUExecutionProvider"])
words = list(dict.fromkeys(word for topic in topics for word in [topic["label"], *topic["terms"]]))
vectors = []
for start in range(0, len(words), 16):
    batch = tokenizer.encode_batch(words[start:start+16])
    inputs = dict(input_ids=[t.ids for t in batch], attention_mask=[t.attention_mask for t in batch],
                  token_type_ids=[t.type_ids for t in batch])
    output = session.run(None, {k.name: np.asarray(inputs[k.name], dtype=np.int64) for k in session.get_inputs()})[0]
    vectors.extend(output[:, 0] if output.ndim == 3 else output)
matrix = np.asarray(vectors)
matrix -= matrix.mean(axis=0)
matrix /= np.linalg.norm(matrix, axis=1, keepdims=True)
packed = base64.b64encode(np.rint(matrix*127).astype(np.int8).tobytes()).decode()
data = dict(topics=topics, words=words, packed=packed)
(root/"concepts.js").write_text("const concepts="+json.dumps(data,ensure_ascii=False)+";\n", "utf8")
print(matrix.shape)
