# Bundled models

Written by `node scripts/fetch-models.mjs`.

## u2netp.onnx

U²-Net-P (u2netp) salient object detection, Apache-2.0

- Source: https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx
  (ONNX export distributed with the rembg project, https://github.com/danielgatis/rembg, unmodified)
- Original work: "U²-Net: Going Deeper with Nested U-Structure for Salient Object Detection", Xuebin Qin, Zichen Zhang,
  Chenyang Huang, Masood Dehghan, Osmar R. Zaiane and Martin Jagersand, Pattern Recognition 106 (2020), 107404.
  Code and weights: https://github.com/xuebinqin/U-2-Net
- License: Apache License 2.0, https://www.apache.org/licenses/LICENSE-2.0
- Input: 1 × 3 × 320 × 320 float32, RGB, (x / 255 - mean) / std with mean (0.485, 0.456, 0.406) and std (0.229, 0.224, 0.225)
- Output: seven 1 × 1 × 320 × 320 saliency maps, the first is the fused mask
