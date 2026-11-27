# Local CPU / Intel-iGPU Whisper inference (incl. Darija fine-tunes) on an i5-1035G1 Windows laptop — research notes (as of Nov 2026)

Target: i5-1035G1 (4C/8T Ice Lake, AVX-512, ~15 W laptop part), 32 GB RAM, Intel UHD (Gen11) iGPU, Windows 11, Python 3.13, currently faster-whisper `small` int8. Workload: 10-90 min videos, segment timestamps needed.

## Q1. Measured speed (RTF) of faster-whisper on CPU int8 by model size; compute hours per audio hour on a 4-core laptop

### Takeaway
The only primary CPU benchmark is for `small`: about 7.6x real time int8 sequential, about 15x batched, on a desktop i7-12700K with 8 threads. Nobody has published CPU timings for medium, large-v3 or turbo under controlled conditions. From the available ratios, a 4-core 15 W Ice Lake laptop probably gets about 3-5x real time for `small` int8 and roughly real time for `medium`. `large-v3` is likely 2x+ slower than real time. `large-v3-turbo` probably lands between medium and large-v3. These laptop figures are inferences, not measurements.

### Cited Findings
- Official faster-whisper README CPU benchmark (13-min audio, Intel Core i7-12700K, 8 threads, beam 5; faster-whisper v1.1.0, whisper.cpp v1.7.2): openai/whisper fp32 6m58s; whisper.cpp fp32 2m05s; whisper.cpp (OpenVINO) fp32 1m45s; faster-whisper fp32 2m37s; faster-whisper fp32 batch_size=8 1m06s; **faster-whisper int8 1m42s (1477 MB RAM)**; **faster-whisper int8 batch_size=8 51s (3608 MB RAM)**. — [faster-whisper README](https://github.com/SYSTRAN/faster-whisper)
- README GPU reference (RTX 3070 Ti, large-v2, 13 min, beam 5): faster-whisper fp16 1m03s, batch 8 17s; int8 59s, int8 batch 8 16s. So batching gives about 3.5-4x on GPU and about 2x on CPU. — [faster-whisper README](https://github.com/SYSTRAN/faster-whisper)
- Turbo vs large-v3 on GPU (13-min audio, RTX 2080 Ti, beam 5): faster-whisper large-v3 int8 52.6s, distil-large-v3 int8 22.5s, **large-v3-turbo int8 19.6s**; LibriSpeech-clean WER 4.594 / 2.392 / 1.919. Turbo was about 2.7x faster than large-v3 on GPU. — [faster-whisper issue #1030](https://github.com/SYSTRAN/faster-whisper/issues/1030); [deepdml turbo CT2 discussion](https://huggingface.co/deepdml/faster-whisper-large-v3-turbo-ct2/discussions/3)
- Community French benchmark (RTX 3060 Laptop GPU, int8, sequential): small 53 s, medium 106 s, large-v3 217 s, large-v3-turbo 39 s transcribe time; WER small 10.5, medium 10.7, large-v2 8.5, turbo 9.5 (large-v3 had an outlier of 17.6 sequential, 7.9 batched). — [issue #1030](https://github.com/SYSTRAN/faster-whisper/issues/1030)
- YouTube-Commons subset (hardware not stated): large-v3-turbo WER 13.40% at 129.5x; large-v3 13.20% at 55.3x; large-v2 14.10% at 54.6x; distil-large-v3 (English-only) 15.00% at 142.9x. — [issue #1030](https://github.com/SYSTRAN/faster-whisper/issues/1030)
- Community CPU int8 numbers on about 2 min of audio (units presumably seconds, hardware unspecified): small.en 14.0, medium 43.1, large-v1 76.0, large-v2 75.4. That puts medium at about 3x small and large at about 5.4x small on CPU. — [geekodour gist](https://gist.github.com/geekodour/8734b3bf22b8ede61fb5bfc92ce68fe3)
- `WhisperModel(cpu_threads=0)` is the default, and a non-zero value overrides `OMP_NUM_THREADS`. The docstring says "4 by default", which conflicts with the code. — [faster-whisper transcribe.py](https://raw.githubusercontent.com/SYSTRAN/faster-whisper/master/faster_whisper/transcribe.py)
- Turbo keeps the large-v3 encoder (32 layers) and cuts the decoder to 4 layers. — summarized in [search results citing turbo model card / issue #1030](https://github.com/SYSTRAN/faster-whisper/issues/1030) (secondary)
- Long-file memory: an 11-hour MP3 pushed RAM past 26 GB and the CLI was killed (large-v3 and turbo alike). Not a concern for 90-min files on 32 GB. — [issue #1030](https://github.com/SYSTRAN/faster-whisper/issues/1030)

### Inferences
- The i7-12700K test used 8 threads on P-cores at desktop clocks (~4.7-4.9 GHz boost, 125 W+). The i5-1035G1 has 4 physical cores, a 1.0 GHz base / 3.6 GHz boost and a 15 W TDP that throttles under sustained load. I estimate it is **2.5-4x slower** on this workload. Ice Lake's AVX-512 VNNI may help int8 in CTranslate2, which partly offsets the gap.
- Estimated laptop numbers (sequential int8, beam 5; batched with batch 8 is about 1.5-2x faster):
  - `small`: RTF ≈ 0.3-0.5 → **~20-30 min compute per audio hour** (batched ~12-18 min).
  - `medium` (~3x small): RTF ≈ 0.9-1.5 → **~1-1.5 h per audio hour**.
  - `large-v3` (~5.5x small): RTF ≈ 1.7-2.7 → **~2-3 h per audio hour**. A 90-min video would take 3-4 h.
  - `large-v3-turbo`: on CPU the 32-layer encoder dominates more than on GPU, so the 2.7x GPU speedup over large-v3 probably shrinks to about 1.5-2.5x → **~1-1.5 h per audio hour** (roughly medium speed with better quality).
  - `distil-large-v3/3.5`: speed similar to turbo, but these are English-only and useless for Darija.
- Set `cpu_threads=4` (physical cores) and compare against 8. Hyper-threading rarely helps GEMM-bound int8 work. Use mains power and the "Best performance" power mode, because 15 W throttling has a large effect on long files.

### Gaps
- I found no published controlled CPU benchmark of faster-whisper medium, large-v3 or large-v3-turbo on a 4-core laptop CPU, and none on Ice Lake specifically. The user should time a 5-min clip per model.
- I could not confirm whether CTranslate2's int8 CPU path uses AVX-512 VNNI on Ice Lake (oneDNN/MKL backends would normally use it).

## Q2. Converting a HF Transformers Whisper fine-tune (e.g. Darija) to CTranslate2 for faster-whisper

### Takeaway
Use `ct2-transformers-converter --model <hf_id_or_dir> --output_dir <dir> --copy_files tokenizer.json preprocessor_config.json --quantization int8` (or float16 or int8_float32). The main pitfalls:
- missing `tokenizer.json` in the fine-tune repo;
- missing `preprocessor_config.json` for large-v3-based fine-tunes, which need 128 mel bins;
- wrong or missing `alignment_heads` from `generation_config.json`, which break or degrade word timestamps;
- occasional gibberish output from fp16-quantized fine-tunes.

### Cited Findings
- Official command: `pip install "transformers[torch]>=4.23"` then `ct2-transformers-converter --model openai/whisper-large-v3 --output_dir whisper-large-v3-ct2 --copy_files tokenizer.json preprocessor_config.json --quantization float16`. `--model` accepts a Hub ID or a local directory. `--copy_files` is optional: without a copied tokenizer, the tokenizer config is downloaded when the model loads. Conversion is also available from Python. — [faster-whisper README](https://github.com/SYSTRAN/faster-whisper)
- faster-whisper 0.10.0 added large-v3 support "including loading feature size from `preprocessor_config.json`". The 128-mel input of large-v3 and turbo depends on that file being in the converted directory. — [faster-whisper releases](https://github.com/SYSTRAN/faster-whisper/releases)
- Alignment heads: converters copied them from `generation_config.json`, and CTranslate2 needed support for them. A related fix concerned `is_multilingual`, which affected language detection. — [HF discussion, faster-whisper-large-v3](https://huggingface.co/bababababooey/faster-whisper-large-v3/discussions/1)
- In one model, wrong `alignment_heads` in `generation_config.json` / `ctranslate2/config.json` pointed at more decoder layers than the model has. That caused a memory error with `word_timestamps=True` (faster-whisper #688). — [bofenghuang french-distil discussion](https://huggingface.co/bofenghuang/whisper-large-v3-french-distil-dec2/discussions/1)
- OpenAI later updated its own `generation_config.json` files to add word-level alignment heads. Fine-tunes made from older snapshots may not have them. — [openai/whisper-base PR #21](https://huggingface.co/openai/whisper-base/discussions/21/files)
- A turbo conversion with "wrong alignment heads and tokenizer config" mostly hurt word timestamps (deepdml). The mobiuslabs conversion was called "closer to the official one". — [issue #1030, MahmoudAshraf97 comment](https://github.com/SYSTRAN/faster-whisper/issues/1030)
- Fine-tuned model gives gibberish after conversion (ctranslate2 4.1.0, faster-whisper 1.0.1). Suggested workarounds: drop the float16 quantization flag, set `condition_on_previous_text=False`. — [faster-whisper issue #825](https://redirect.github.com/SYSTRAN/faster-whisper/issues/825)

### Inferences
- Practical recipe for a Darija fine-tune `X/whisper-small-darija`:
  1. `huggingface-cli download X/whisper-small-darija --local-dir src`
  2. Check that `src` has `tokenizer.json`, `preprocessor_config.json` and `generation_config.json`. If `tokenizer.json` is missing (common when only `vocab.json` + `merges.txt` were pushed), regenerate it with `WhisperTokenizerFast.from_pretrained(src).save_pretrained(src)`, or copy the files from the matching base OpenAI checkpoint (same size and version). If `generation_config.json` lacks `alignment_heads`, copy them from the matching base `openai/whisper-*` config.
  3. `ct2-transformers-converter --model src --output_dir ct2 --copy_files tokenizer.json preprocessor_config.json --quantization int8`. Quantization can also be chosen at load time via `compute_type`.
  4. Load with `WhisperModel("ct2", device="cpu", compute_type="int8")` and force `language="ar"`.
- Alignment heads come from the base model's cross-attention. After full fine-tuning they are only approximate, so word timestamps from a fine-tune may be less accurate than from base models. Segment timestamps are unaffected, unless the fine-tune was trained without timestamp tokens: many HF fine-tunes use the HF trainer's default `<|notimestamps|>` data, which can degrade timestamp prediction. Test this.
- The converter needs `torch` + `transformers` installed (conversion only). That can be done in a separate venv if torch is awkward on Python 3.13.

### Gaps
- I did not verify the exact faster-whisper fallback when `tokenizer.json` is absent. From memory of the code, it downloads `openai/whisper-tiny`'s tokenizer, which is fine for standard multilingual vocab but wrong if the fine-tune changed the vocab. Unverified in this session.
- I found no primary source on Darija-specific HF fine-tunes and their CT2 conversion success. This is outside the scope I could research here.

## Q3. Intel-optimized alternatives: OpenVINO, whisper.cpp (Vulkan/OpenVINO), ONNX Runtime — speed, fine-tune support, timestamps

### Takeaway
The only head-to-head CPU number (faster-whisper README, small, 8 threads) shows whisper.cpp+OpenVINO fp32 (1m45s) roughly tied with faster-whisper int8 sequential (1m42s) and well behind faster-whisper int8 batched (51s). OpenVINO GenAI's WhisperPipeline supports custom HF fine-tunes via `optimum-cli export openvino`, segment timestamps, and (since 2026.0) word timestamps, and can target the Intel iGPU. whisper.cpp 1.8.3+ claims big iGPU gains through Vulkan, but the measured gains are on Arc-class iGPUs, not Gen11 UHD. None of these is clearly faster than batched faster-whisper int8 on this CPU. OpenVINO on the iGPU is the only realistic way to offload work.

### Cited Findings
- faster-whisper README CPU table: whisper.cpp fp32 2m05s; whisper.cpp (OpenVINO) fp32 1m45s; faster-whisper int8 1m42s; faster-whisper int8 batch 8 51s (small, 13 min, i7-12700K, 8 threads). — [faster-whisper README](https://github.com/SYSTRAN/faster-whisper)
- **OpenVINO GenAI**:
  - Export with `optimum-cli export openvino --model openai/whisper-base whisper_ov`.
  - INT8 static quantization: `--quant-mode int8 --dataset librispeech --num-samples 32`.
  - Segment timestamps: `generate(..., return_timestamps=True)` → `result.chunks` with `start_ts/end_ts/text`.
  - Word timestamps: `word_timestamps=True` must be passed to the pipeline **constructor** (it decomposes the cross-attention SDPA) and to `generate()`.
  - Audio over 30 s is handled automatically with sequential 30-s windows.
  - Language set as `"ar"` / `"<|ar|>"`. Device `"CPU"` or `"GPU"`. Input must be 16 kHz normalized audio.
  - [OpenVINO GenAI speech recognition docs](https://openvinotoolkit.github.io/openvino.genai/docs/use-cases/speech-recognition)
- OpenVINO 2026.0 added word-level timestamps to WhisperPipeline on CPU/GPU/NPU and **removed support for the deprecated stateless Whisper decoder**, so models must be exported as stateful (recent optimum-intel). The 2026.4 release (16 Sep 2026) is the latest found. — [OpenVINO release notes](https://docs.openvino.ai/releasenotes); [Phoronix OpenVINO 2026.0](https://phoronix.com/news/intel-openvino-2026.0-released)
- Optimum-Intel `OVModelForSpeechSeq2Seq` loads any Hub Whisper with `export=True` as a near drop-in for Transformers. The CLI route has existed since optimum-intel 1.12. An OpenVINO notebook measured distil-large-v2 at 3.064 s with PyTorch vs 1.819 s with OpenVINO (1.68x), a comparison against PyTorch, not faster-whisper. — [OpenVINO blog: Whisper/Distil-Whisper + NNCF](https://blog.openvino.ai/blog-posts/optimizing-whisper-and-distil-whisper-for-speech-recognition-with-openvino-and-nncf); [Distil-Whisper OpenVINO notebook](https://docs.openvino.ai/2024/notebooks/distil-whisper-asr-with-output.html)
- Pre-converted INT8 OpenVINO Whisper models exist (e.g. `OpenVINO/whisper-tiny-int8-ov`, weights compressed to INT8 by NNCF). — [HF OpenVINO/whisper-tiny-int8-ov](https://huggingface.co/OpenVINO/whisper-tiny-int8-ov)
- **whisper.cpp**:
  - Integer quantization (e.g. Q5_0 via `quantize`).
  - Backends: CUDA, Vulkan, OpenVINO (encoder only, x86 CPUs and Intel GPUs; build `-DWHISPER_OPENVINO=1`; model via `convert-whisper-to-openvino.py`; first run compiles and caches a device blob; recommended OpenVINO 2026.3.0), SYCL, BLAS and others.
  - Segment timestamps by default. Word-level output via `-ml 1` (experimental).
  - Silero VAD via `--vad`.
  - Python bindings are third-party only (e.g. pywhispercpp).
  - Memory: small ~852 MB, medium ~2.1 GB, large ~3.9 GB.
  - [whisper.cpp README](https://github.com/ggml-org/whisper.cpp)
- whisper.cpp 1.8.3 claims "up to 12x" for integrated AMD/Intel GPUs via Vulkan. A more conservative measurement on a Core Ultra 7 155H (Arc iGPU) gave a 3-4x RTF improvement over CPU-only. If the GPU backend fails to initialize, whisper.cpp silently falls back to CPU. An older 7th-gen Intel iGPU failed with "can not find preferred GPU platform". — [Phoronix whisper.cpp 1.8.3](https://phoronix.com/news/whisper-cpp-1.8.3-12x-perf); [whisper.cpp PR #3492](https://github.com/ggml-org/whisper.cpp/pull/3492); [lavx news summary](https://news.lavx.hu/article/whisper-cpp-1-8-3-unlocks-12x-speedup-for-speech-recognition-on-integrated-amd-and-intel-gpus); [Home Assistant thread](https://community.home-assistant.io/t/intel-gpu-accelerated-speech-to-text-using-whisper-cpp-in-docker/851772)
- Build: `cmake -B build -DGGML_VULKAN=1`. Requires a Vulkan-capable driver. — [Phoronix / whisper.cpp docs via search](https://phoronix.com/news/whisper-cpp-1.8.3-12x-perf)
- Older data (2022, original openai/whisper): OpenVINO was ~1.5x faster on tiny and ~2x on base vs PyTorch CPU. — [openai/whisper discussion #208](https://github.com/openai/whisper/discussions/208)

### Inferences
- **Gen11 UHD (64 EU, i5-1035G1) is far weaker than Arc (128 Xe-cores-class) iGPUs**, so the 3-4x Vulkan gain on a 155H should not be expected here. The realistic outcome is parity with the CPU, or a modest gain from offloading the encoder while the CPU decodes. This is untested; benchmark it.
- whisper.cpp with HF fine-tunes: the repo has `models/convert-h5-to-ggml.py` for HF Transformers checkpoints. It is not mentioned in the README text I fetched, so it is unverified this session. It requires cloning openai/whisper for mel filters and the tokenizer.
- For fine-tuned Darija models, OpenVINO (`optimum-cli export openvino --model <darija-ft> --weight-format int8 out_dir`, then `openvino_genai.WhisperPipeline(out_dir, "GPU", word_timestamps=True)`) is the most "official" Intel path, with segment and word timestamps. Worth testing on both "CPU" and "GPU" devices. `--weight-format int8/int4` exists in optimum-cli generally, but the page I fetched only showed `--quant-mode int8`.
- ONNX Runtime: I found no evidence that it beats CTranslate2 int8 on CPU for Whisper. I did not research it in depth.

### Gaps
- I found no benchmark of faster-whisper vs OpenVINO GenAI WhisperPipeline on the same Intel CPU, and none for OpenVINO on a Gen11 UHD iGPU.
- I found no whisper.cpp Vulkan benchmark on Ice Lake UHD. There is a whisper.cpp benchmark discussion on legacy i5 hardware (#3752) that I did not read.
- ONNX Runtime and Intel Extension for PyTorch (IPEX, now largely folded into upstream PyTorch) were not researched in depth.

## Q4. Batched inference, VAD, beam size and other speed/accuracy settings; Arabic hallucination and repetition mitigation

### Takeaway
`BatchedInferencePipeline` (faster-whisper ≥1.1.0) roughly doubles CPU throughput (small int8: 1m42s → 51s). It has VAD on by default and forces `condition_on_previous_text=False`. It also ignores the compression-ratio, log-prob, no-speech and hallucination-silence fallbacks, so it trades robustness checks for speed. For Arabic and Darija, the standard mitigations are: VAD on, `condition_on_previous_text=False`, a forced `language="ar"`, temperature fallback kept with its thresholds left at their defaults (not None), plus `repetition_penalty` / `no_repeat_ngram_size`, which faster-whisper does expose.

### Cited Findings
- Versions: faster-whisper 1.1.0 (21 Nov 2024) introduced the new batched inference ("4x faster and accurate"), large-v3-turbo support, ~3x faster VAD on CPU and ~3x faster feature extraction. 1.1.1 (Jan 2025) fixed VAD RAM OOM. 1.2.0 (Aug 2025) added distil-large-v3.5 and silence removal in batched mode. **1.2.1 (31 Oct 2025)** upgraded to Silero-VAD v6. — [faster-whisper releases](https://github.com/SYSTRAN/faster-whisper/releases)
- Usage: `BatchedInferencePipeline(model=model).transcribe(audio, batch_size=16)`, a drop-in replacement. Silero VAD by default only removes silence over 2 s and can be tuned via `vad_parameters` (e.g. `min_silence_duration_ms=500`). VAD is on by default in batched mode. — [faster-whisper README](https://github.com/SYSTRAN/faster-whisper)
- Defaults:
  - `WhisperModel.transcribe`: `beam_size=5`, `temperature=[0.0,0.2,...,1.0]`, `compression_ratio_threshold=2.4`, `log_prob_threshold=-1.0`, `no_speech_threshold=0.6`, `condition_on_previous_text=True`, `repetition_penalty=1`, `no_repeat_ngram_size=0`, `hallucination_silence_threshold=None`, `word_timestamps=False`, `vad_filter=False`.
  - Batched: `batch_size=8`, `vad_filter=True`, `without_timestamps=True`. Batched mode does not use the compression/log-prob/no-speech thresholds, forces `condition_on_previous_text=False` and `hallucination_silence_threshold=None`, but supports `word_timestamps`.
  - `hallucination_silence_threshold` only works when `word_timestamps=True`.
  - Also available: `hotwords`, `initial_prompt`, `prefix`, `chunk_length`, `max_new_tokens`, `language_detection_segments`.
  - [faster-whisper transcribe.py](https://raw.githubusercontent.com/SYSTRAN/faster-whisper/master/faster_whisper/transcribe.py)
- Batched mode defaults to `without_timestamps=True`. Segment timestamps then come from VAD chunk boundaries rather than Whisper timestamp tokens, which gives coarser segments. — [faster-whisper transcribe.py](https://raw.githubusercontent.com/SYSTRAN/faster-whisper/master/faster_whisper/transcribe.py)
- Previous-text conditioning drives propagation: one bad output gets fed forward as a prompt and spreads repetition loops. A 2026 arXiv paper measured conditioning on previous text raising Whisper large-v3 WER by >190 pp on CORAAL and >500 pp on Earnings22, and proposes "Whisper-CD". — [arXiv 2603.06193](https://arxiv.org/pdf/2603.06193)
- Arabic–English thread: use VAD splitting and `condition_on_previous_text=False`, and do **not** set the no-speech / log-prob / compression-ratio thresholds to None. Wrong early language detection biases later chunks, so force the language. — [HF forum: Whisper for Arabic–English](https://discuss.huggingface.co/t/whisper-for-arabic-english-speech-with-indian-accent/173020)
- Disabling `condition_on_previous_text` makes the model less prone to loops, but text may be inconsistent across windows. Distil-whisper usage in the README also sets `condition_on_previous_text=False`. — [faster-whisper README](https://github.com/SYSTRAN/faster-whisper); [openai/whisper discussion #679](https://github.com/openai/whisper/discussions/679)
- Fine-tune gibberish was mitigated by `condition_on_previous_text=False`. — [issue #825](https://redirect.github.com/SYSTRAN/faster-whisper/issues/825)
- A turbo streaming hallucination workaround: `initial_prompt`, disabling word timestamps, and using the better (mobiuslabs) conversion. Leading silence partly helped. — [issue #1030](https://github.com/SYSTRAN/faster-whisper/issues/1030)

### Inferences
- Speed levers on CPU, ranked:
  1. Model size, the largest effect.
  2. `BatchedInferencePipeline` with `batch_size` 4-8 on CPU. RAM is ample: about +2 GB for small at batch 8.
  3. `beam_size=1` (greedy), probably ~1.5-2x faster decoding at a small WER cost. Not measured in the sources found.
  4. `vad_filter=True`, which skips silence and music. Large gains on videos with pauses.
  5. `compute_type="int8"`, already in use.
  6. `cpu_threads=4`.
- Recommended robust sequential config for Darija: `language="ar", task="transcribe", vad_filter=True, vad_parameters={"min_silence_duration_ms":500}, condition_on_previous_text=False, beam_size=5 (or 1-2 for speed), temperature=[0,0.2,0.4,0.6], compression_ratio_threshold=2.4, log_prob_threshold=-1.0, no_speech_threshold=0.6, repetition_penalty=1.1, no_repeat_ngram_size=3-4`. Also `word_timestamps=True, hallucination_silence_threshold=2.0` if word timing is needed. The specific values are heuristics, not sourced benchmarks.
- Batched mode is faster but drops the temperature-fallback quality checks. For hallucination-prone Darija audio, consider a post-filter: drop segments with very low `avg_logprob`, high `compression_ratio` or high `no_speech_prob`, which segments still expose.
- Darija is code-switched (Arabic, French, Amazigh borrowings). Forcing `language="ar"` may transliterate French into Arabic script or translate it, so test it against auto-detect per segment.

### Gaps
- I found no Arabic- or Darija-specific quantitative study of hallucination rates under these settings.
- I found no measurement of the beam_size=1 vs 5 speed delta on CPU in faster-whisper.

## Q5. Word-level timestamps for Arabic/Darija: faster-whisper, WhisperX alignment, stable-ts

### Takeaway
faster-whisper's built-in `word_timestamps=True` (cross-attention DTW via alignment heads) works for Arabic without extra models, and its accuracy depends on correct alignment heads in the converted model. WhisperX's default Arabic aligner is `jonatasgrosman/wav2vec2-large-xlsr-53-arabic`. It was trained on MSA-heavy Common Voice 6.1 + Arabic Speech Corpus with no Darija data, so Darija alignment quality is uncertain. Out-of-vocabulary characters are handled as wildcards rather than dropped.

### Cited Findings
- faster-whisper: `transcribe(..., word_timestamps=True)` → `segment.words` with `start/end/word`. Works in batched mode too. — [faster-whisper README](https://github.com/SYSTRAN/faster-whisper); [transcribe.py](https://raw.githubusercontent.com/SYSTRAN/faster-whisper/master/faster_whisper/transcribe.py)
- WhisperX `DEFAULT_ALIGN_MODELS_HF["ar"] = "jonatasgrosman/wav2vec2-large-xlsr-53-arabic"`. In `align()`, characters missing from the model dictionary are treated as wildcards: they map to an extra emission column holding the max non-blank score per frame. — [WhisperX alignment.py](https://raw.githubusercontent.com/m-bain/whisperX/main/whisperx/alignment.py)
- The WhisperX README says languages without tested defaults need a phoneme-based HF ASR model tested on your data. — [WhisperX README (fork mirror)](https://github.com/jebdu/whisperX)
- The jonatasgrosman Arabic model is an XLSR-53 large fine-tune on Common Voice 6.1 + Arabic Speech Corpus at 16 kHz. — [HF model card](https://huggingface.co/jonatasgrosman/wav2vec2-large-xlsr-53-arabic)
- An alternative Arabic forced aligner derived from the same model exists: `parseh/aligner-ar`. — [HF parseh/aligner-ar](https://huggingface.co/parseh/aligner-ar)
- OpenVINO GenAI WhisperPipeline also offers word timestamps (constructor flag) since 2026.0. whisper.cpp offers experimental `-ml 1` word output. — [OpenVINO GenAI docs](https://openvinotoolkit.github.io/openvino.genai/docs/use-cases/speech-recognition); [whisper.cpp README](https://github.com/ggml-org/whisper.cpp)

### Inferences
- For a clip-cutting app, segment-level timestamps plus faster-whisper's built-in word timestamps are probably enough. WhisperX adds a ~1.2 GB wav2vec2 model, a torch dependency, and an extra CPU pass, likely minutes per hour of audio, for uncertain gains on Darija.
- Wav2vec2 CTC alignment on Darija should still align roughly where the transcript is in Arabic script, because acoustics overlap with MSA. Latin-script French words and Arabizi digits (3, 7, 9) become wildcards, which degrades precision.
- stable-ts (stable-whisper) can wrap faster-whisper (`stable_whisper.load_faster_whisper`) to regroup and stabilize timestamps and suppress silence. From prior knowledge only: not fetched this session.

### Gaps
- I found no evaluation of any Arabic wav2vec2 aligner on Moroccan Darija.
- I did not fetch stable-ts docs or its current Python 3.13 status.

## Q6. Python 3.13 / Windows compatibility of each option

### Takeaway
The faster-whisper stack is installable on Windows + Python 3.13: CTranslate2 has shipped cp313 win_amd64 wheels since 4.6.0 (Apr 2025), and later 4.7.x/4.8.x exist. OpenVINO runtime has supported Python 3.13 since 2025.0, and 2026.4 lists 3.10-3.14. WhisperX and the HF conversion step need torch, the heaviest dependency. Isolating them, or doing conversion in a separate venv, keeps the main app light.

### Cited Findings
- ctranslate2 4.6.0 (released 2025-04-08) has a CPython 3.13 Windows x86-64 wheel. Later releases exist (4.7.1, which even has a cp314t Windows wheel; 4.8.1 on a mirror). An older GitHub issue reported no cp313 Windows wheel before 4.6.0. — [PyPI ctranslate2](https://pypi.org/project/ctranslate2); [piwheels](https://www.piwheels.org/project/ctranslate2); [CERN mirror 4.8.1](https://simple-repository.app.cern.ch/project/ctranslate2); [CTranslate2 issue #1817](https://github.com/OpenNMT/CTranslate2/issues/1817)
- faster-whisper requires Python ≥3.9 and uses PyAV (bundled FFmpeg, no system FFmpeg needed). On CPU, no CUDA/cuDNN is needed. — [faster-whisper README](https://github.com/SYSTRAN/faster-whisper)
- OpenVINO: Python 3.13 support was announced in 2025.0 (NNCF to follow). openvino 2026.4.0 lists Python 3.10-3.14 classifiers. openvino-genai 2026.4.0.0 (16 Sep 2026) requires Python ≥3.10; I did not confirm its cp313 Windows wheel directly. optimum-intel 2.2.0 is on the mirror. — [PyPI openvino](https://pypi.org/project/openvino); [OpenVINO 2025.0 release notes](https://www.intel.com/content/www/us/en/developer/articles/release-notes/openvino/2025-0.html); [openvino-genai mirror](https://simple-repository.app.cern.ch/project/openvino-genai); [optimum-intel mirror](https://simple-repository.app.cern.ch/project/optimum-intel)
- whisper.cpp builds on Windows with MSVC/MinGW. The OpenVINO build recommends Python 3.10 for the conversion script. Python bindings are third-party. — [whisper.cpp README](https://github.com/ggml-org/whisper.cpp)
- A community project ships Windows Vulkan builds of whisper.cpp. — [DomoticX/whisper.cpp-windows-vulkan](https://github.com/DomoticX/whisper.cpp-windows-vulkan)

### Inferences
- Lowest-risk path on Python 3.13:
  - Keep faster-whisper ≥1.2.1 + ctranslate2 ≥4.6 in the app.
  - Do HF→CT2 conversion in a throwaway venv (any Python) with torch + transformers.
  - Prototype OpenVINO GenAI in a separate venv. If it wins on the iGPU, integrate it.
- If you use whisper.cpp, call the prebuilt `whisper-cli.exe` through subprocess rather than through Python bindings. That avoids binding build issues on 3.13.

### Gaps
- I did not verify torch, onnxruntime (used by faster-whisper's Silero VAD) or WhisperX wheel availability for Python 3.13 on Windows in this session.
- I did not verify that openvino-genai ships a cp313 Windows wheel (it likely does, given that openvino core supports 3.13).
