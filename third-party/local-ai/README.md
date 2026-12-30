# Local inference runtime provenance
Build-time pinned archive: @huggingface/transformers 3.7.2 (Apache-2.0), https://github.com/huggingface/transformers.js.
Only the upstream browser bundle, matching WASM and WASM module, and licenses are packaged. No model weights bundled. The upstream archive SHA512 is pinned in scripts/prepare-local-ai-runtime.py.
Bundled ONNX Runtime Web version from Transformers package dependencies: 1.22.0-dev.20250409-89f8206ba4 (MIT). LICENSE and ThirdPartyNotices from https://github.com/microsoft/onnxruntime/tree/89f8206ba4. Hugging Face Jinja (MIT); license from npm package 0.5.1 (upstream dependency range ^0.5.1).
No modification to upstream engine. Model remains onnx-community/Qwen2.5-0.5B-Instruct (existing model; no model redistribution). User permission required to download model files.
