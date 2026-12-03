"""合成铸件纹理二分类基线；运行：python casting_baseline.py。"""
from pathlib import Path
import json
import site
site.main()  # 兼容默认未启用 site-packages 的内嵌 Python。
import numpy as np
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (accuracy_score, confusion_matrix, roc_auc_score,
                             ConfusionMatrixDisplay, RocCurveDisplay)
from sklearn.model_selection import train_test_split
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

SEED = 42
rng = np.random.default_rng(SEED)
OUT = Path(__file__).resolve().parent / "results"
OUT.mkdir(parents=True, exist_ok=True)
yy, xx = np.mgrid[:64, :64]
images, labels = [], np.repeat([0, 1], 100)
for label in labels:
    noise = rng.normal(size=(64, 64))
    smooth = sum(np.roll(noise, (dy, dx), axis=(0, 1))
                 for dy in range(-2, 3) for dx in range(-2, 3)) / 25
    image = (rng.uniform(0.45, 0.6) + rng.uniform(0.06, 0.1) * noise
             + 0.08 * smooth + 0.025 * np.sin(xx / 5 + rng.uniform(0, 6)))
    if label:
        # 每张缺陷图均加入一条随机方向裂纹和 1–3 个气孔。
        angle, cx, cy = rng.uniform(0, np.pi), *rng.uniform(20, 44, 2)
        along = (xx - cx) * np.cos(angle) + (yy - cy) * np.sin(angle)
        across = -(xx - cx) * np.sin(angle) + (yy - cy) * np.cos(angle)
        crack = ((np.abs(across - 1.1 * np.sin(along / 4)) < rng.uniform(0.6, 1.2))
                 & (np.abs(along) < rng.uniform(12, 25)))
        image[crack] -= rng.uniform(0.18, 0.35)
        for _ in range(rng.integers(1, 4)):
            px, py = rng.uniform(8, 56, 2)
            pore = (xx - px) ** 2 + (yy - py) ** 2 < rng.uniform(2, 4) ** 2
            image[pore] -= rng.uniform(0.18, 0.35)
    images.append(np.clip(image, 0, 1))
images = np.asarray(images, dtype=np.float32)
assert images.shape == (200, 64, 64) and np.bincount(labels).tolist() == [100, 100]


def features(image):
    """无标签手工特征：灰度分布、暗像素占比与梯度统计。"""
    centered = image - np.median(image)
    gradient = np.hypot(*np.gradient(image))
    return [image.std(), *np.quantile(centered, [0.01, 0.05, 0.1, 0.9]),
            np.mean(centered < -0.15), np.mean(centered < -0.25),
            gradient.mean(), *np.quantile(gradient, [0.9, 0.99])]


X = np.array([features(image) for image in images])
train, test = train_test_split(np.arange(200), test_size=0.3,
                               stratify=labels, random_state=SEED)
model = make_pipeline(StandardScaler(), LogisticRegression(random_state=SEED, max_iter=1000))
model.fit(X[train], labels[train])  # 标准化仅拟合训练集，避免数据泄漏。
pred = model.predict(X[test])
prob = model.predict_proba(X[test])[:, 1]
accuracy = accuracy_score(labels[test], pred)
auc = roc_auc_score(labels[test], prob)
cm = confusion_matrix(labels[test], pred, labels=[0, 1])
fig, ax = plt.subplots(figsize=(5, 4))
RocCurveDisplay.from_predictions(labels[test], prob, ax=ax, name="Logistic regression")
ax.plot([0, 1], [0, 1], "k--", alpha=0.4)
ax.set_title("Synthetic casting defects: test ROC")
fig.tight_layout()
fig.savefig(OUT / "roc_curve.png", dpi=180)
plt.close(fig)
fig, ax = plt.subplots(figsize=(5, 4))
ConfusionMatrixDisplay(cm, display_labels=["Normal", "Defect"]).plot(ax=ax, cmap="Blues")
ax.set_title("Test confusion matrix")
fig.tight_layout()
fig.savefig(OUT / "confusion_matrix.png", dpi=180)
plt.close(fig)
metrics = {"seed": SEED, "samples": 200, "image_shape": [64, 64],
           "train_samples": len(train), "test_samples": len(test),
           "train_class_counts": np.bincount(labels[train]).tolist(),
           "test_class_counts": np.bincount(labels[test]).tolist(),
           "accuracy": accuracy, "roc_auc": auc, "confusion_matrix": cm.tolist()}
(OUT / "metrics.json").write_text(json.dumps(metrics, indent=2), encoding="utf-8")
print(json.dumps(metrics, indent=2))
print(f"Results saved to: {OUT}")
