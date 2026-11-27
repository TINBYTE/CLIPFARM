# Open-source ASR models for Moroccan Darija (state as of 25 Nov 2026)

Method note: Hugging Face Hub searched through its public API (`/api/models?search=darija|moroccan|maghrebi|darija asr|darija stt|arabic dialect whisper`, pipeline `automatic-speech-recognition`, sorted by downloads) on 2026-11-25. Download counts are the Hub's rolling ~30-day figure on that date. Model cards were read in full (raw README). Papers read: Casablanca (EMNLP 2024), NADI 2026 shared task (arXiv 2609.27086), Bulbul (arXiv 2608.21950, Aug 2026), GigaSpeech 3 (arXiv 2611.02476, Nov 2026), Tachelhiyt-Darija (ICNLSP 2025). Unless stated otherwise, WER/CER numbers are **self-reported by model authors** and are **not comparable across test sets**. Darija has no standard spelling, so WER is high even when CER is low.

## 1. Whisper models fine-tuned on Darija (Hugging Face Hub)

### Takeaway
Dozens of Darija Whisper fine-tunes exist, but most are small personal projects with no or in-distribution-only evaluation. The ones worth testing are `anaszil/whisper-large-v3-turbo-darija` (LoRA, most downloaded, MIT), its code-switching continuation `afyfbadreddine77/whisper-large-v3-turbo-darija`, and `BounharAbdelaziz/Morocco-Darija-STT-large` (gated, but a public faster-whisper/CTranslate2 conversion exists). The only Whisper fine-tune evaluated on an independent Moroccan test set (`Tilas/whisper-lv3-darija-marco-30h`) gets 39.2% WER on the MoulSot test set and 58.9% on Casablanca-Morocco. That is roughly the same level as the Qwen3-ASR-based MoulSot model on MoulSot, but worse on Casablanca.

### Cited Findings
**Most downloaded Darija ASR repos (Hub API, 2026-11-25):** `anaszil/whisper-large-v3-turbo-darija` 6,107 dl; `atlasia/moulsot.v0.3` 3,105; `boumehdi/wav2vec2-large-xlsr-moroccan-darija` 1,682; `ychafiqui/whisper-medium-darija` 280; `amineouaki/whisper-medium-darija-combined` 216; `ychafiqui/whisper-small-darija` 176; `kawtarBld/Morocco-Darija-STT-large-ct2` 128; `Tilas/whisper-lv3-darija-marco-30h` 119; `BounharAbdelaziz/Morocco-Darija-STT-large` 71. A "maghrebi" search returns only two tiny 2024 whisper-small repos (`otozz/whisper-small-finetune_maghrebi`, 13 dl). — [HF API search darija](https://huggingface.co/api/models?search=darija&pipeline_tag=automatic-speech-recognition&sort=downloads)

**`anaszil/whisper-large-v3-turbo-darija`** (created 2025-11-09)
- A LoRA adapter (PEFT, r=16, alpha=32, on q/k/v/out/fc1/fc2) on `openai/whisper-large-v3-turbo`. MIT licence. Trained 5 epochs, about 4.1 h on one H100, on a **private** Darija corpus segmented into clips of 30 s or less ("to be released soon"). — [model card](https://huggingface.co/anaszil/whisper-large-v3-turbo-darija)
- Reports WER 24.88% and CER 8.28%, measured on "a held-out subset from the same data distribution", not a public benchmark. The author blames the WER/CER gap on the lack of standard Darija spelling. Decoding uses `language="Arabic"`. — [model card](https://huggingface.co/anaszil/whisper-large-v3-turbo-darija)

**`afyfbadreddine77/whisper-large-v3-turbo-darija`** (created 2026-11-20)
- Continues training the anaszil LoRA on the code-switched dataset `afyfbadreddine77/darija-asr-augmented`. MIT licence. — [model card](https://huggingface.co/afyfbadreddine77/whisper-large-v3-turbo-darija)
- Test WER 6.84% on its own split: pure Darija 7.89% (n=19), Darija+English 7.40% (n=125), Darija+French 7.38% (n=280), Darija+French+English 3.51% (n=60). The author warns this is not a like-for-like comparison with anaszil's 24.88%.
- Output keeps Darija in Arabic script and French/English in Latin script. Example from the card: "غادي confirmer معاك لـ rendez-vous غدا". Code: [GitHub badrafyf77/darija-whisper-asr](https://github.com/badrafyf77/darija-whisper-asr). — [model card](https://huggingface.co/afyfbadreddine77/whisper-large-v3-turbo-darija)

**`BounharAbdelaziz/Morocco-Darija-STT-large`** (created 2025-01-14)
- Gated (the README returns "Access … is restricted"). Its author belongs to the AtlasIA ecosystem (also Al-Atlas LLM). — [HF repo](https://huggingface.co/BounharAbdelaziz/Morocco-Darija-STT-large)
- **CTranslate2/faster-whisper conversion:** `kawtarBld/Morocco-Darija-STT-large-ct2` (2026-11-16), Apache-2.0, "no additional training". Usage: `WhisperModel(..., compute_type="int8")` with `language="ar"`. The card states "The converted model has not been independently benchmarked". — [ct2 card](https://huggingface.co/kawtarBld/Morocco-Darija-STT-large-ct2)

**`Tilas/whisper-lv3-darija-marco-30h`** (2026-05-20)
- A LoRA (r=32, all-linear, rsLoRA) on `openai/whisper-large-v3`, trained on a 30 h sample of `atlasia/MoulSot-Full` (config `100-gt-2.5`). Apache-2.0. — [model card](https://huggingface.co/Tilas/whisper-lv3-darija-marco-30h)
- **MoulSot test (n=1,962):** WER 39.23% / CER 14.23%; code-switched subset 41.28% / 17.71%; monolingual 38.93% / 13.72%. RTF 0.166.
- **Casablanca-Morocco (OOD, n=500):** WER 58.92% / CER 21.78%. Baseline WER at the start of training was 82.59%.
- This is part of a study comparing Qwen2-Audio with Whisper. The companion adapter is `Tilas/qwen2-audio-darija-marco-30h`. — [model card](https://huggingface.co/Tilas/whisper-lv3-darija-marco-30h)

**`amineouaki/whisper-medium-darija-combined`** (2026-08-02)
- `openai/whisper-medium` trained on 8 public Hub Darija datasets: `adiren7/darija_speech_to_text`, `mohamedmou/moroccan-darija-asr-dataset-split`, `afyfbadreddine77/darija-asr-dataset`, `ntariklk/darija-merged-asr`, `atlasia/Moroccan-Darija-Wiki-Audio-Dataset`, `Datasmartly/moroccan_darija_audio`, `RHEZLOUNE/darija-restaurant-audio`, `anaszil/Segmented-Moroccan-Darija-Wiki-Audio-Dataset`. Apache-2.0. — [model card](https://huggingface.co/amineouaki/whisper-medium-darija-combined)
- Reports WER 3.46% / CER 1.35% on a "combined" custom set. This is implausibly low for spontaneous Darija and is likely in-distribution or read speech. The same author also released whisper-small, wav2vec2 and HuBERT variants (`amineouaki/*-darija-combined`). — [model card](https://huggingface.co/amineouaki/whisper-medium-darija-combined)

**Whisper large-v3 LoRAs trained on DODa audio (`atlasia/DODa-audio-dataset`)**
- `AhmedTaOu/whisper-large-v3-darija-lora` (2026-11-17, Apache-2.0): WER 47.14 / CER 16.06 (normalized) on the DODa held-out test split. — [model card](https://huggingface.co/AhmedTaOu/whisper-large-v3-darija-lora)
- `Hafsa0/whisper-large-v3-darija-lora` (2026-05-06): about 10k examples, LoRA r=8 on the decoder q/v only, trained on a T4. No metrics. — [model card](https://huggingface.co/Hafsa0/whisper-large-v3-darija-lora)

**`ychafiqui/whisper-medium-darija` and `ychafiqui/whisper-small-darija`** (2024-09-27)
- Apache-2.0. Trained on "the Darija Speech to Text dataset", 3 epochs. The auto-generated card has no metrics. — [model card](https://huggingface.co/ychafiqui/whisper-medium-darija)

**Other small or low-information repos:** `Anass-Srk/fine-tuned-whisper-small-darija` (2024), `TaloCreations/whisper-darija-finetuned` (2025), `aymanebiri/whisper-small-darija` (2026), `C-Ilyas/whisper-base-darija` (2024), `basbao/whisper-tiny-finetune-Moroccan-darija` (2025), `KandirResearch/Whisper-Small-Darija` (2025), `EtMmohammedHafsati/whisper-{base,small}-darija-merged-diarized` (2026), `ayb98top/my-moroccan-darija-whisper` (2026-10). — [HF API search](https://huggingface.co/api/models?search=darija&pipeline_tag=automatic-speech-recognition&sort=downloads)

**Multi-dialect Arabic Whisper fine-tunes that include Moroccan**
- `oddadmix/whisper-large-v3-arabic-dialectal-v2` (2026-07-12, 1,604 dl) and `oddadmix/whisper-large-v3-turbo-arabic-dialectal-v2` (1,283 dl) are trained on `oddadmix/lahgtna-v3-small` (52k train / 2.6k test, 13 dialects). — [model card](https://huggingface.co/oddadmix/whisper-large-v3-arabic-dialectal-v2)
- Moroccan (`ma`, 200 clips): **WER 0.340 / CER 0.099** for the large-v3-v2 model. Overall results: large-v3-v2 0.320, turbo-v2 0.332, medium-v2 0.342, small-v2 0.403, nemotron-3.5-asr-v2 0.423, qwen3-asr-1.7b-v2 0.478, cohere-transcribe-arabic-dialectal-v2 0.514, qwen3-asr-0.6b-v2 0.551. The author notes that Maghrebi dialects are the hardest.
- A CTranslate2 version exists (`SohailElsek/whisper-large-v3-arabic-dialectal-v2-ct2`, 2026-11-05), as do GGUF and sherpa-onnx versions of the turbo-v2 (`dmouayad/...`). — [model card](https://huggingface.co/oddadmix/whisper-large-v3-arabic-dialectal-v2); [HF API search](https://huggingface.co/api/models?search=arabic+dialect+whisper&sort=downloads)

**Output script and language token:** Whisper fine-tunes are run with the Arabic language token (`language="ar"` or `"arabic"`), because Whisper has no Darija token. — [Tilas card](https://huggingface.co/Tilas/whisper-lv3-darija-marco-30h); [kawtarBld ct2 card](https://huggingface.co/kawtarBld/Morocco-Darija-STT-large-ct2)

### Inferences
- Script: every Whisper fine-tune found outputs Arabic script. None outputs Latin "arabizi". Whether French stays in Latin script depends on the training transcripts. The afyfbadreddine77 and MoulSot-trained models keep Latin French; DODa-, wiki- and MDVC-trained models are probably Arabic-only, but this has not been verified.
- The anaszil and afyfbadreddine77 models are LoRA adapters. To use them with faster-whisper, you must merge the adapter into the base model (`merge_and_unload`) and then run `ct2-transformers-converter`. I found no public CT2 conversion of anaszil.
- Fine-tunes trained without timestamp tokens (most HF Seq2SeqTrainer recipes) can degrade Whisper's native segment timestamps. Word timestamps through faster-whisper's cross-attention alignment should still work, but quality has not been measured for Darija.
- Self-reported in-distribution WERs (3–25%) say little about real-world quality. Independent tests on MoulSot and Casablanca put the best models at about 35–40% and 53–60% WER respectively.

### Gaps
- Training data and metrics for `BounharAbdelaziz/Morocco-Darija-STT-large` could not be read (gated). `BounharAbdelaziz/Moroccan-Darija-STT-large-v1.6.9` and `Nmaghura/VoxaPlus` (60M) appear in search results but returned no public metadata.
- No independent benchmark scores anaszil, afyfbadreddine77 or Bounhar on a common test set.
- "ISMA", the MoulSot leaderboard's second entry (WER 39.20), is not identified anywhere I could find. Its weights and openness are unknown.

## 2. Other architectures (wav2vec2/XLS-R/HuBERT, Qwen3-ASR, MMS, Seamless, NeMo, Voxtral, Omnilingual, Cohere, Moroccan projects)

### Takeaway
The current best-documented open Darija model is **`atlasia/moulsot.v0.3`**, a full fine-tune of Qwen3-ASR-1.7B by AtlasIA (Morocco) under Apache-2.0. It was trained on about 102 h of Gemini-labelled YouTube Darija with French and English kept in Latin script. It scores #1 on the small Moroccan Darija ASR leaderboard (WER 38.99 / CER 12.58), and an independent replication confirms about 35% WER on MoulSot test, about 54% on Casablanca-Morocco and about 59% on the Meta Omnilingual `ary` test (normalized). Other options:
- **Meta Omnilingual ASR** covers `ary_Arab` and is the strongest zero-shot model on Bulbul-Morocco (45.3 WER for the 7B LLM model).
- **wav2vec2 Darija CTC** models are small and give native frame timestamps, but are older.
- **MMS has no `ary` adapter.**
- **SeamlessM4T-v2** handles Moroccan poorly on Casablanca but moderately on Bulbul.
- **NVIDIA Canary/Parakeet and Voxtral (2507)** do not list Arabic. NVIDIA's Arabic FastConformer models are MSA-oriented.

### Cited Findings
**atlasia/moulsot.v0.3** (repo created 2026-04-12; 3,105 dl)
- Base `Qwen/Qwen3-ASR-1.7B`, Apache-2.0, languages ary/ar, dataset `atlasia/MoulSot-Full`. The card claims about 1,500 h of curated audio with an 80 h gold subset, and "native support for code-switching (Darija ↔ French ↔ Arabic)". Inference uses `pip install qwen_asr`, `Qwen3ASRModel.from_pretrained("atlasia/moulsot.v0.3")`, `transcribe(..., language="Arabic")`, and MLX through `mlx-audio`. — [model card](https://huggingface.co/atlasia/moulsot.v0.3)
- Benchmark on the card: MoulSot v0.1 WER 66.78 / CER 21.30; **v0.3 WER 38.99 / CER 12.58**; ISMA 39.20 / 13.47. Data pipeline: [GitHub atlasia-ma/MoulSot](https://github.com/atlasia-ma/MoulSot). — [model card](https://huggingface.co/atlasia/moulsot.v0.3)
- The leaderboard Space `abdeljalilELmajjodi/moroccan_darija_asr_leaderboard` (created 2026-04-13) contains only these three rows. Its README concedes that WER and CER are "often insufficient" for Darija's code-switching and spelling variation. — [results.csv](https://huggingface.co/spaces/abdeljalilELmajjodi/moroccan_darija_asr_leaderboard/raw/main/results.csv); [Space](https://huggingface.co/spaces/abdeljalilELmajjodi/moroccan_darija_asr_leaderboard)
- Repackaged versions: MLX Q4 at `kamalaitbrahim/nassem-asr-darija` and `-q6` (2026-10), and a GGUF of a 0.6B Darija Qwen3-ASR at `Anas0079/qwen3-asr-darija-0.6b-gguf`. — [nassem card](https://huggingface.co/kamalaitbrahim/nassem-asr-darija); [HF API search](https://huggingface.co/api/models?search=darija+asr&sort=downloads)

**Independent replication: `hamzadr2/qwen3-asr-1.7b-darija-moulsot-replica`** (2026-10-12)
- **What the data actually contains:** MoulSot-Full is built from public YouTube vlogs, podcasts, interviews and commentary, transcribed automatically by **Gemini 2.5 Pro** prompted to keep French and English words in Latin script.
- Only **101.9 h are labelled** (79,857 clips; the card says "80 h"). The roughly 2,760 h in the `extra-*` configs are untranscribed.
- In training, 8.1% of words are in Latin script and 24% of clips contain at least one Latin-script word. The MoulSot test set has only 1.2% Latin-script words.
- 1,850 of the 1,993 test clips reappear untranscribed in `extra-gt-2.5`.
- Output is "Arabic script, with French and English words kept in Latin script".

  — [replica card](https://huggingface.co/hamzadr2/qwen3-asr-1.7b-darija-moulsot-replica)
- MoulSot recipe as reconstructed from its trainer_state: full fine-tune in bf16, LR 5e-5, cosine schedule over 5 epochs, effective batch 16, published checkpoint at the end of epoch 3. The official Qwen3-ASR SFT script has a left-padding label-masking quirk, which MoulSot inherited. — [replica card](https://huggingface.co/hamzadr2/qwen3-asr-1.7b-darija-moulsot-replica)
- **Results table** (normalized protocol, WER % / CER %):

  | Model | MoulSot test | Casablanca-Morocco test | Meta Omnilingual `ary_Arab` test | DVoice 2.0 test |
  |---|---|---|---|---|
  | Qwen3-ASR-1.7B, untuned | 72.55 / 28.52 | 84.19 / 37.38 | 76.81 / 43.06 | 90.90 / 51.10 |
  | atlasia/moulsot.v0.3 | 34.96 / 12.68 | 53.88 / 19.59 | 58.98 / 35.29 | 95.68 / 56.95 |
  | replica | 34.97 / 12.42 | 53.11 / 19.19 | 58.48 / 35.07 | 95.15 / 56.61 |

  The replica and MoulSot are statistically indistinguishable. Under MoulSot's own protocol, MoulSot v0.3 scores 38.75 / 13.73 on MoulSot test and 62.99 / 22.44 on Casablanca. — [replica card](https://huggingface.co/hamzadr2/qwen3-asr-1.7b-darija-moulsot-replica)
- The card flags DVoice as uninformative, because its read-speech transcription convention differs from YouTube-style transcripts. It also notes that the leaderboard figure (38.99) comes from an unpublished 1,936-word test set, not from the MoulSot-Full test set. — [replica card](https://huggingface.co/hamzadr2/qwen3-asr-1.7b-darija-moulsot-replica)

**Qwen3-ASR base (`Qwen/Qwen3-ASR-1.7B`, 2026-01-28)**
- Covers 30 languages including "Arabic (ar)", with no Arabic dialects listed.
- The timestamp module `Qwen/Qwen3-ForcedAligner-0.6B` supports only 11 languages (zh, en, yue, fr, de, it, ja, ko, pt, ru, es). **Arabic is not included.**
- Streaming mode does not return timestamps.

  — [Qwen3-ASR card](https://huggingface.co/Qwen/Qwen3-ASR-1.7B)

**wav2vec2 / XLS-R / HuBERT**
- `boumehdi/wav2vec2-large-xlsr-moroccan-darija` (updated 2024-04-12, 1,682 dl, 35 likes, Apache-2.0): XLS-R-53 fine-tuned on 57 h of the MDVC corpus (over 1,000 h of Darija). Reports validation WER 0.0849 on its own split. Outputs Arabic script, e.g. "قالت ليا هاد السيد هادا ما كاينش بحالو". — [model card](https://huggingface.co/boumehdi/wav2vec2-large-xlsr-moroccan-darija)
- `speechbrain/asr-wav2vec2-dvoice-darija` (2022, Apache-2.0; AIOX Labs/DVoice): XLS-R-53 + CTC. On DVoice v2.0 test, CER 5.85 / WER 18.28 (read speech). An ONNX port exists at `codebucketsolutions/asr-wav2vec2-dvoice-darija-onnx` (2026-11). — [model card](https://huggingface.co/speechbrain/asr-wav2vec2-dvoice-darija)
- Other repos: `aioxlabs/dvoice-darija` (2022); `bouim/hubert-large-arabic-darija` (2022); `hassanaitnacer/wav2vec2-large-xlsr-moroccan-darija-v2…v4` (2024); `STT-Darija-ORG/wav2vec2-1b-d-no-aug-v2` and XLS-R-300m variants (2025-06); `oumni/darija-wav2vec2-asr` (2026); `darija-asr-host/wav2vec2-darija-arabizi-int8` (2026-11-19, apparently Latin/arabizi output, judging by the name only). — [HF API search darija](https://huggingface.co/api/models?search=darija&pipeline_tag=automatic-speech-recognition&sort=downloads); [HF API search darija stt](https://huggingface.co/api/models?search=darija+stt&sort=downloads)

**Meta MMS**
- The `facebook/mms-1b-all` model card's language list contains `shi` (Tachelhit) and `kab` (Kabyle) but **no `ary`**, so there is no Moroccan Arabic adapter. — [mms-1b-all card](https://huggingface.co/facebook/mms-1b-all)
- MMS-1b-all zero-shot: Casablanca-Morocco WER/CER 96.91 / 49.01 ([Casablanca paper](https://arxiv.org/html/2410.04527v1)); Bulbul Morocco 83.8 / 29.5 ([Bulbul](https://arxiv.org/pdf/2608.21950)).

**SeamlessM4T-v2-large:** Casablanca-Morocco zero-shot 95.18 / 58.29 (91.01 / 54.97 with preprocessing) ([Casablanca](https://arxiv.org/html/2410.04527v1)); Bulbul Morocco 56.1 / 21.6 ([Bulbul](https://arxiv.org/pdf/2608.21950)).

**Meta Omnilingual ASR** (paper Nov 2025, arXiv 2511.09690)
- Covers 1,600+ languages and lists `ary_Arab` (Moroccan Arabic) as a low-resource language. The `facebook/omnilingual-asr-corpus` dataset has an `ary_Arab` test split (434 utterances, CC BY 4.0). — [Omnilingual paper](https://arxiv.org/html/2511.09690v1); [replica card](https://huggingface.co/hamzadr2/qwen3-asr-1.7b-darija-moulsot-replica)
- **Bulbul Morocco zero-shot (WER/CER):**

  | Model | WER / CER |
  |---|---|
  | OmniLLM-7B | **45.3 / 12.2** |
  | OmniLLM-3B | 48.0 / 13.9 |
  | OmniLLM-1B | 49.1 / 14.5 |
  | OmniLLM-300M | 54.0 / 16.3 |
  | OmniCTC-1B | 60.0 / 20.6 |
  | OmniCTC-7B | 65.9 / 38.3 |
  | OmniCTC-3B | 68.5 / 39.8 |
  | OmniCTC-300M | 81.5 / 53.4 |

  — [Bulbul](https://arxiv.org/pdf/2608.21950)
- Transformers ports: `hf-audio/omniasr-ctc-300m-v2` and `hf-audio/omniasr-llm-300m-v2` (2026-11-13). — [HF API search omniASR](https://huggingface.co/api/models?search=omniASR&sort=downloads)
- Darija fine-tune **`Lmaana/lmaana-2.4`** (2026-09): full CTC fine-tune of OmniASR-CTC-3B-v2 on about 91.7 h (80% "Dataset13", 20% corrected MoulSot). Results: MoulSot test WER 39.53 / CER 12.56; Dataset13 test 38.11 / 16.16. Licence "other", gated. — [Lmaana-2.4 card](https://huggingface.co/Lmaana/lmaana-2.4)

**Cohere Transcribe Arabic (`CohereLabs/cohere-transcribe-arabic-07-2026`, July 2026)**
- 2B-parameter Conformer encoder-decoder, Apache-2.0, gated by click-through. No timestamps, no diarization. The limitations section reports "inconsistent performance on code-switched audio". — [model card](https://huggingface.co/CohereLabs/cohere-transcribe-arabic-07-2026)
- Open Universal Arabic leaderboard as of 07.07.2026: average WER 25.87 vs 36.86 for Whisper large-v3; on Casablanca (all 8 dialects pooled) 49.71 / 20.66 vs 71.81 / 35.04. — [model card](https://huggingface.co/CohereLabs/cohere-transcribe-arabic-07-2026)
- The Moroccan dialectal fine-tune `oddadmix/cohere-transcribe-arabic-07-2026-dialectal-v2` scores 0.352 WER on `ma` (vs 0.517 for the base). — [oddadmix cohere card](https://huggingface.co/oddadmix/cohere-transcribe-arabic-07-2026-dialectal-v2)
- It was the backbone of several top NADI 2026 systems. — [NADI 2026](https://arxiv.org/pdf/2609.27086)

**NVIDIA**
- `nvidia/stt_ar_fastconformer_hybrid_large_pcd_v1.0` (2024-12) and `nvidia/stt_ar_fastconformer_hybrid_large_pc_v1.0` (2024-11) exist. — [HF API search](https://huggingface.co/api/models?search=nvidia+arabic&sort=downloads)
- NVIDIA FastConformer models held the top two places on the Open Universal Arabic leaderboard as of Aug 2025. — [Open Universal Arabic ASR Leaderboard paper](https://arxiv.org/pdf/2412.13788)
- The `nvidia/canary-1b-v2` and `nvidia/parakeet-tdt-0.6b-v3` cards contain no mention of Arabic (Hub README check). — [canary-1b-v2](https://huggingface.co/nvidia/canary-1b-v2)
- A community repo `imane99/nemotron-darija-asr` (2026-06) is empty. oddadmix's nemotron-3.5-asr-v2 dialectal model averages 0.423 WER over 13 dialects. — [oddadmix card](https://huggingface.co/oddadmix/whisper-large-v3-arabic-dialectal-v2)

**Voxtral:** the `mistralai/Voxtral-Mini-3B-2507` and `Voxtral-Small-24B-2507` cards contain no mention of Arabic (Hub README check). A community LoRA `DrIAmed/Voxtral-Darija-ASR` (2026-03) reports only a validation loss (2.87, overfitting after epoch 3) and no WER. — [Voxtral Mini 3B](https://huggingface.co/mistralai/Voxtral-Mini-3B-2507); [DrIAmed card](https://huggingface.co/DrIAmed/Voxtral-Darija-ASR)

**Other audio LLMs**
- Qwen2-Audio Darija LoRAs (`Tilas/qwen2-audio-darija-marco-30h`, `Tilas/qwen2audio-darija-multitask`, 2026).
- VibeVoice-ASR Darija LoRAs (`Mohcinimohamed/vibevoice-asr-darija-lora`, `mohamedmou/vibevoice-asr-darija`, 2026; empty cards).
- Gemma-4 E2B/E4B were added to the Open Universal Arabic leaderboard on 2026-04-21.

  — [HF API search](https://huggingface.co/api/models?search=darija&pipeline_tag=automatic-speech-recognition&sort=downloads); [leaderboard GitHub](https://github.com/Natural-Language-Processing-Elm/open_universal_arabic_asr_leaderboard)

**Amazigh:** the ICNLSP 2025 Tachelhiyt-Darija parallel corpus (Chouaib Doukkali Univ.) has 2,772 segments. Zero-shot Whisper-large-v3 scores Tachelhiyt 145.54 / 85.86 WER/CER, which is unusable. — [ICNLSP 2025](https://aclanthology.org/2025.icnlsp-1.37.pdf)

### Inferences
- **Timestamps for Qwen3-ASR/MoulSot:** the Qwen forced aligner lacks Arabic, so timestamps need a separate aligner. Options include an MMS/wav2vec2 CTC forced aligner such as `MahmoudAshraf/mms-300m-1130-forced-aligner`, which appears in Hub listings, or a Darija CTC model (boumehdi). This is an extra pipeline step compared with Whisper/faster-whisper, which gives segment and word timestamps natively.
- MoulSot and its replica are trained on YouTube podcast, vlog and interview audio, which matches the target domain (YouTube podcasts and street talk) more closely than any other training set found.
- Because the MoulSot labels come from Gemini 2.5 Pro, the model reproduces Gemini's spelling conventions and is in effect a distilled Gemini.
- OmniLLM-7B's strong zero-shot Bulbul result (45.3) suggests that fine-tuning Omnilingual on MoulSot could beat MoulSot. Lmaana-2.4 (CTC-3B) roughly ties MoulSot on the MoulSot test set (39.5 vs about 39), so this is not yet proven.

### Gaps
- No published WER for MoulSot v0.3 or the Darija Whisper fine-tunes on Bulbul-Morocco. No Omnilingual or Cohere zero-shot score on Casablanca-Morocco.
- No Darija result for Qwen2.5-Omni, Gemma-3n/4 audio, Voxtral Transcribe 2 or Granite Speech.
- I found no MBZUAI Darija-specific open ASR model.
- DarijaBERT-adjacent teams (AIOX Labs: DVoice) have released nothing new since 2022–2024.

## 3. Published benchmarks covering Darija: vanilla Whisper vs fine-tunes

### Takeaway
Zero-shot Whisper large-v3 is poor on Moroccan Darija: about 83–87% WER on Casablanca-Morocco, 71.7% on Bulbul-Morocco and 76% on a read Darija set. Whisper large-v3-turbo scores 67.5% WER on Bulbul-Morocco, slightly better than large-v3 there. Fine-tuning on Moroccan data roughly halves the WER: about 35–39% on MoulSot test, and 53–62% on Casablanca-Morocco for MoulSot, Whisper-LV3-LoRA and the MGB-5 Whisper. Moroccan is consistently among the hardest Arabic varieties.

### Cited Findings
**Casablanca (UBC-NLP, EMNLP 2024; HF `UBC-NLP/Casablanca`, CC BY-NC-ND 4.0)**
- Dataset: 48 h over 8 dialects; Morocco has 6.25 h, 1 h of test, 598 code-switched segments, 3.2 words/s (the fastest dialect).
- Zero-shot Morocco WER/CER (no preprocessing / with preprocessing):

  | Model | No preprocessing | With preprocessing |
  |---|---|---|
  | Whisper large-v3 | 87.20 / 44.41 | 83.05 / 42.09 |
  | Whisper large-v2 | 88.55 / 46.57 | 84.52 / 44.02 |
  | SeamlessM4T-v2-large | 95.18 / 58.29 | — |
  | MMS-1b-all | 96.91 / 49.01 | — |
  | Whisper fine-tuned on MGB-5 (Moroccan) | 61.58 / 21.25 | — |

  — [Casablanca paper](https://arxiv.org/html/2410.04527v1)
- Later scores on the Casablanca-Morocco test (1,045 clips): moulsot.v0.3 53.88 / 19.59 normalized; Qwen3-ASR-1.7B untuned 84.19 / 37.38 ([replica card](https://huggingface.co/hamzadr2/qwen3-asr-1.7b-darija-moulsot-replica)). Tilas Whisper-LV3 LoRA: 58.92 / 21.78 on a 500-clip sample ([Tilas card](https://huggingface.co/Tilas/whisper-lv3-darija-marco-30h)).

**Bulbul (arXiv 2608.21950, Aug 2026; CC BY-NC 4.0, release announced)**
- 275 speakers in 11 countries; Morocco has 1,169 utterances (2.30 h), split 50/50 dev/test, speaker-disjoint.
- Zero-shot, Morocco ("Maghrib") dialectal WER/CER:

  | Model | WER / CER |
  |---|---|
  | Whisper large-v3 | 71.7 / 33.1 |
  | **Whisper large-v3-turbo** | **67.5 / 25.2** |
  | SeamlessM4T | 56.1 / 21.6 |
  | MMS-1B | 83.8 / 29.5 |
  | OmniLLM-7B | 45.3 / 12.2 |
  | OmniCTC-1B | 60.0 / 20.6 |

- On accented MSA read by Moroccans, Whisper-v3 scores 18.4 / 7.1, which shows the problem is dialect, not accent.

  — [Bulbul](https://arxiv.org/pdf/2608.21950)

**Other benchmarks and test sets**
- **MoulSot-Full test** (atlasia, 2026): 1,962–1,993 clips, 3.53 h, YouTube domain. — [replica card](https://huggingface.co/hamzadr2/qwen3-asr-1.7b-darija-moulsot-replica)
- **Tachelhiyt-Darija (ICNLSP 2025)**, read Darija, 300 test samples: zero-shot Whisper-small 89.72 / 60.47, Whisper-large-v3 76.08 / 34.44. A fine-tuned Whisper-small reaches 4.26 / 1.38, an easy read-speech in-domain set. — [ICNLSP 2025](https://aclanthology.org/2025.icnlsp-1.37.pdf)
- **lahgtna-v3-small Moroccan split** (200 clips): oddadmix Whisper-large-v3 dialectal-v2 0.340 / 0.099. A zero-shot turbo figure for Moroccan is not given; the turbo figure on the 932-clip mixed-dialect set is 0.590 WER. — [oddadmix card](https://huggingface.co/oddadmix/whisper-large-v3-arabic-dialectal-v2); [oddadmix turbo card](https://huggingface.co/oddadmix/whisper-large-v3-turbo-arabic-dialectal)
- **Open Universal Arabic ASR Leaderboard** (Elm; Interspeech 2025; last update 2026-04-21): test sets are SADA, Common Voice 18, MASC clean/noisy, MGB-2 and Casablanca (8 dialects pooled). There is no Moroccan-specific column. Whisper large-v3 average is 36.86 WER. — [leaderboard GitHub](https://github.com/Natural-Language-Processing-Elm/open_universal_arabic_asr_leaderboard); [paper](https://arxiv.org/pdf/2412.13788)
- **NADI 2026 (ArabicNLP 2026)**: the Robust ASR subtask uses unreleased Casablanca test audio downsampled to 4 kHz. Top systems:

  | Rank | Team | Approach | WER / CER |
  |---|---|---|---|
  | 1 | Wifaq | 4× w2v-BERT-2.0 CTC + KenLM + ROVER, training data incl. Casablanca, Omnilingual and MoulSot | 43.24 / 19.75 |
  | 2 | Resonate | Cohere Transcribe Arabic fine-tune | 50.29 / 24.43 |
  | — | Whisper-large-v3 baseline | — | 81.37 / 45.89 |

  These are country averages. The per-country Moroccan ASR breakdown is not in the overview paper. The code-switched subtask was **Tunisian**, not Moroccan. — [NADI 2026](https://arxiv.org/pdf/2609.27086)
- **GigaSpeech 3** (39k h, Nov 2026) covers Algerian, Egyptian, Iraqi, Saudi and Syrian, **not Moroccan**. — [GigaSpeech 3](https://arxiv.org/pdf/2611.02476)

**Datasets on the Hub usable for Darija ASR**
- `atlasia/MoulSot-Full` (licence not declared).
- `atlasia/DODa-audio-dataset`, `atlasia/Moroccan-Darija-Wiki-Audio-Dataset`, `UBC-NLP/Casablanca`, `BrunoHays/DVOICEv2.0-Darija` (CC BY 4.0), and `facebook/omnilingual-asr-corpus` `ary_Arab` (CC BY 4.0).
- Plus the community sets listed under amineouaki above.

  — [replica card](https://huggingface.co/hamzadr2/qwen3-asr-1.7b-darija-moulsot-replica); [amineouaki card](https://huggingface.co/amineouaki/whisper-medium-darija-combined)

### Inferences
- Whisper-turbo is not worse than large-v3 on Moroccan zero-shot (Bulbul 67.5 vs 71.7 WER), but both are far from usable without fine-tuning.
- Ranking on spontaneous Moroccan speech, with the evidence available:
  1. MoulSot-class Qwen3-ASR fine-tunes ≈ Lmaana (OmniCTC-3B fine-tune)
  2. Whisper-LV3 LoRA on MoulSot data
  3. Zero-shot Omnilingual LLM-7B
  4. Zero-shot Whisper, Seamless and MMS
- Each step uses a different test set, so this is an approximate ordering.

### Gaps
- No single benchmark scores all the main candidates (moulsot.v0.3, anaszil-turbo, Bounhar-large, oddadmix-v2, Lmaana, Omnilingual-7B, Cohere) on the same Moroccan YouTube-style test set.
- The Open Universal Arabic leaderboard's Hugging Face table was not retrieved, and it has no Moroccan-only column.
- MADAR is a text corpus. I found no MADAR speech ASR numbers.

## 4. French code-switching: Latin script kept or transliterated?

### Takeaway
Only models trained on transcripts that keep French in Latin script reproduce that convention. The documented cases are the MoulSot family (Gemini-labelled, Latin French and English) and `afyfbadreddine77/whisper-large-v3-turbo-darija`. Vanilla Whisper produces no code-switched Latin words at all and transliterates French into Arabic script. Code-switched segments remain harder: about 41% WER against 39% for monolingual segments for the Whisper-LV3 MoulSot LoRA.

### Cited Findings
- In the Casablanca experiments, Whisper "produced no code-switched words under any setting", and its Auto/Arabic outputs were transliterations. The Casablanca dataset ships both a Latin-script and an Arabic-transliterated version of the code-switched references. — [Casablanca paper](https://arxiv.org/html/2410.04527v1)
- MoulSot-Full labels keep French and English in Latin script: 8.1% of training words, 24% of training clips. The fine-tuned model outputs Arabic script with Latin French/English. — [replica card](https://huggingface.co/hamzadr2/qwen3-asr-1.7b-darija-moulsot-replica)
- On the MoulSot test, the Whisper-LV3 LoRA scores 41.28 / 17.71 on code-switched segments vs 38.93 / 13.72 monolingual. — [Tilas card](https://huggingface.co/Tilas/whisper-lv3-darija-marco-30h)
- afyfbadreddine77: Darija+French 7.38% WER (n=280) on its own test set. Example: "غادي confirmer معاك لـ rendez-vous غدا". — [model card](https://huggingface.co/afyfbadreddine77/whisper-large-v3-turbo-darija)
- MoulSot card: "Code-switching handling is strong but not perfect". — [MoulSot card](https://huggingface.co/atlasia/moulsot.v0.3)
- Cohere Transcribe Arabic: "inconsistent performance on code-switched audio" (it targets Arabic-English). — [Cohere card](https://huggingface.co/CohereLabs/cohere-transcribe-arabic-07-2026)
- The NADI 2026 code-switched subtask (Tunisian with French and English) shows that fine-tuned systems reach about 14.4% WER, while the Whisper-large-v3 baseline scores 88.60%. Measures that helped included lifting Arabic-only decoding constraints and oversampling Latin-script references. — [NADI 2026](https://arxiv.org/pdf/2609.27086)

### Inferences
- wav2vec2 Darija CTC models (boumehdi, DVoice) have Arabic-character vocabularies, so they cannot emit Latin French and will transliterate or garble it.
- Whisper fine-tunes forced to `<|ar|>` will tend to output Arabic script unless the training data contained Latin French.
- No model outputs Latin "arabizi" Darija, except possibly the unverified `darija-asr-host/wav2vec2-darija-arabizi-int8`.

### Gaps
- There is no standard Moroccan code-switching test set; the MoulSot test has only 1.2% Latin words.
- Amazigh and Spanish code-switching is not handled or evaluated by any Darija model found.

## 5. Best quality/size trade-off today

### Takeaway
For YouTube podcasts, interviews and street talk, there are two candidate setups.
- **Accuracy first: `atlasia/moulsot.v0.3`** (1.7B, Apache-2.0, in-domain YouTube training, Latin French, best independently verified Darija scores), or its equivalent replica `hamzadr2/qwen3-asr-1.7b-darija-moulsot-replica`. Its catch is that timestamps need an external aligner.
- **Simplest pipeline with native timestamps: a Whisper large-v3-turbo Darija fine-tune** (809M) run through faster-whisper:
  - anaszil merged, or afyfbadreddine77 for French code-switching;
  - or the ready-made CT2 `kawtarBld/Morocco-Darija-STT-large-ct2`;
  - or the multi-dialect `oddadmix/whisper-large-v3-turbo-arabic-dialectal-v2` (CT2 of the large-v2 version: `SohailElsek/...-ct2`).

  None of these Whisper fine-tunes has an independent Moroccan benchmark.

### Cited Findings
- Sizes and costs: MoulSot = Qwen3-ASR-1.7B ([card](https://huggingface.co/atlasia/moulsot.v0.3)); Whisper large-v3-turbo 809M vs large-v3 1.54B ([oddadmix card](https://huggingface.co/oddadmix/whisper-large-v3-arabic-dialectal-v2)); Whisper-LV3 LoRA RTF 0.166 ([Tilas](https://huggingface.co/Tilas/whisper-lv3-darija-marco-30h)).
- On the same multi-dialect test, the oddadmix Whisper fine-tunes beat a Qwen3-ASR-1.7B fine-tune (0.320/0.332 vs 0.478 WER overall), showing that the backbone ranking depends on data. — [oddadmix card](https://huggingface.co/oddadmix/whisper-large-v3-arabic-dialectal-v2)
- On MoulSot data, Qwen3-ASR full fine-tuning on about 102 h gives about 35–39 WER, versus Whisper-LV3 LoRA on 30 h at 39.2 on the MoulSot test. On Casablanca the gap is wider: 53.9 vs 58.9. — [replica card](https://huggingface.co/hamzadr2/qwen3-asr-1.7b-darija-moulsot-replica); [Tilas card](https://huggingface.co/Tilas/whisper-lv3-darija-marco-30h)
- Quantized and edge ports of MoulSot exist: MLX Q4 and Q6, and a 0.6B GGUF. — [nassem card](https://huggingface.co/kamalaitbrahim/nassem-asr-darija)

### Inferences
- If CER matters more than WER (subtitles and clip search tolerate spelling variants), MoulSot's CER of about 12.5% on in-domain YouTube audio is the best documented figure.
- For a CPU or modest-GPU pipeline that needs timestamps, an int8 faster-whisper turbo fine-tune is the pragmatic choice.
- A quick in-house A/B on 30–60 min of the user's own audio is strongly advised. Compare moulsot.v0.3 against anaszil/afyf turbo against Bounhar-ct2 against oddadmix-v2, scoring normalized CER and also checking that French stays in Latin script.
- wav2vec2 models (300M–1B) are the smallest and give frame-level timestamps. They lack Latin output and have only older, read-speech-biased training data.

### Gaps
- No head-to-head on a common test set between MoulSot and the Darija Whisper-turbo fine-tunes.
- No published timestamp-accuracy evaluation for any Darija model.
- No speed or VRAM measurements for MoulSot.
