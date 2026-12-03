# Sequential PatchCore: Anomaly Detection for Surface Inspection using Synthetic Impurities

Runzhou Mao*, Fraunhofer ITWM, Kaiserslautern, Germany

Juraj Fulir*, Fraunhofer ITWM, Kaiserslautern, Germany Christoph Garth, RPTU Kaiserslautern-Landau, Kaiserslautern, Germany

Petra Gospodnetić, Fraunhofer ITWM, Kaiserslautern, Germany

Abstract—The appearance of surface impurities (e.g., water stains, fingerprints, stickers) is an often-mentioned issue that causes degradation of automated visual inspection systems. At the same time, synthetic data generation techniques for visual surface inspection have focused primarily on generating perfect examples and defects, disregarding impurities. This study highlights the importance of considering impurities when generating synthetic data. We introduce a procedural method to include photorealistic water stains in synthetic data. The synthetic datasets are generated to correspond to real datasets and are further used to train an anomaly detection model and investigate the influence of water stains. The high-resolution images used for surface inspection lead to memory bottlenecks during anomaly detection training. To address this, we introduce Sequential PatchCore - a method to build coresets sequentially and make training on large images using consumer-grade hardware tractable. This allows us to perform transfer learning using coresets pre-trained on different dataset versions. Our results show the benefits of using synthetic data for pre-training an explicit coreset anomaly model and the extended performance benefits of finetuning the coreset using real data. We observed how the impurities and labelling ambiguity lower the model performance and have additionally reported the defect-wise recall to provide an industrially relevant perspective on model performance.

Index Terms—synthetic impurities, anomaly detection, surface inspection

### I. INTRODUCTION

Automated visual surface inspection is an important step in the manufacturing process, ensuring product quality and enabling operational efficiency. The task of a surface inspection system is to consistently and robustly detect defects (e.g., scratches, bumps, dents). However, no surface and no environment are perfect, which is reflected in frequent appearance of so-called surface impurities (e.g. water stains, fingerprints, stickers). Their visual features often share similarities with defect features (see fig. 1), causing either performance degradation of the algorithm, or making the development of the inspection system more complex. What constitutes a defect is always defined by the customer commissioning the inspection system. Therefore, it is difficult to draw a strict line between surface defects and impurities. For the purpose of this work, we consider defects to be geometrical imperfections in the surface structure [1], while impurities refer to extraneous substances attached to the surface [2]. This problem incentivizes the use of anomaly detection models,

which can find different types of unobserved defects and could later be tuned to the target specification. Recent advancements in computer vision have significantly improved surface inspection through deep learning models. However, the issues with impurities have not disappeared [3]. Furthermore, the models rely heavily on large, diverse training datasets, which are often scarce and costly to annotate. Synthetic data generation [4] has emerged as a promising solution to data scarcity, enabling automated generation of photorealistic images and precisely annotated masks. However, synthetic data generation for surface inspection has primarily focused on defect simulation, neglecting the surface impurities. In this work, we address these issues by using water stains to illustrate the importance of incorporating impurities into synthetic datasets. Our contributions are as follows:

• Novel method for generating synthetic water stains,

• Analysis over effects of impurities on anomaly detection models,

• Novel view on model performance for overcoming ambiguous labeling by using defect-wise recall,

• Novel method for resolving memory bottleneck of Patch- Core [5] anomaly detection for high resolution images,

• Dual datasets for anomaly detection on metal surface under the influence of impurities1.

### II. RELATED WORK

#### A. Synthetic Image generation

Research on synthetic image dataset generation can be divided into two main approaches: synthetic image generation using machine learning, where new images are generated based on what the model has observed; and rule-based generation using computer graphics to simulate new images [6]. However, all of them are focusing on the generation of geometry, textures or defects and do not address the generation of surface impurities. Furthermore, the visual surface inspection field lacks an analysis of the effects of impurities on recognition models, despite them being a known problem in industrial systems and shown to affect human inspectors and automatic systems alike [7]–[9]. Generative models, such as Generative Adversarial Networks (GANs) [10]–[12] and Diffusion models [13], were applied for the purpose of enriching industrial datasets through