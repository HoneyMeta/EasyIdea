### APPENDIX A EXAMPLES FROM THE DATASETS

By altering the rotation and scaling of the light source, we achieve domain randomization to observe changes on the object’s surface under different lighting conditions (main paper, Chapter 5.1 Datasets). We use three different light sources: a hexagonal light consistent with the real-world light, the same light rotated 90 degrees along the Z-axis, and the same light doubled in size. While the range of variations in texture and water stains is the same across the three light sources, the specific parameters generated are different, making each image unique.

<div style="text-align: center;"><img src="imgs/img_in_image_box_84_470_580_1289.jpg" alt="Image" width="42%" /></div>

<div style="text-align: center;">Fig. 3: Differences in two groups of texture and water stain distribution patterns under different lighting conditions. The first row in each group displays different illumination patterns, the second row shows the effects of adding water stains, and the third row presents water stain masks on a black background, with red areas indicating water stains. The images on the left exhibit one texture and water stain distribution pattern, while the images on the right show another pattern.</div>

In fig. 3, we can see how these variations affect the object’s surface. Without water stains, different lighting conditions alter the brightness and light distribution in the images, creating notable dark regions in the transition areas between the outline of the light source and its surroundings. With water stains, different lighting conditions impact the visibility and appearance of the stains. In bright areas, the edges of the water stains are more pronounced, while in dark and overexposed areas, the water stains become blurred and difficult to detect. Additionally, the annotations provide a reference for the distribution of water stains.

### APPENDIX B COMMON CAUSES PERFORMANCE DEGRADATION

In fig. 4 we display examples of effects that lower the model performance across images. The examples are collected from predictions of the model trained on real data. The images might be lower resolution than the images in the dataset. The label bias (fig. 4a) is caused by the difficulty of deciding how to annotate the bump defects. As seen in the prediction example, model predicted parts of the bump in the shadow area, but missed parts of the near-overexposed light area. The prediction leakage (fig. 4b) happens when an impurity is nearby a defect, causing the model predictions to ”spill” towards the impurity and merge with the false-positive prediction on the impurity. The appearance change of long scratches, cause false-negatives where the scratch transitions from bright to dark field and vice-versa.

<div style="text-align: center;"><img src="imgs/img_in_image_box_629_836_1088_1383.jpg" alt="Image" width="39%" /></div>

<div style="text-align: center;">Fig. 4: Examples of common effects lowering the model performance. Green pixels are true-positives, red-pixels are false-positives and blue pixels are false-negatives. Best viewed in color.</div>