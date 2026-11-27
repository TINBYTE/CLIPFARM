# Cloud speech-to-text APIs for Moroccan Darija (late 2026)

All pages were checked on 2026-11-25 unless noted. Prices are USD list prices as shown on that date. "Vendor" means the figure comes from the provider itself. "Independent" means it comes from a third party, such as academic work or Artificial Analysis.

## Q1. Which providers explicitly support Moroccan Arabic (ar-MA / ary / "Maghrebi") and which only support generic Arabic?

### Takeaway
Four providers name Moroccan in their documentation or locale tables: Microsoft Azure (`ar-MA`), Google Cloud STT (`ar-MA` on `chirp_3`, `long` and `short`), Deepgram Nova-3 (`ar-MA`) and Speechmatics ("Maghrebi (Moroccan...)"). AssemblyAI also mentions "Maghrebi (including Moroccan)", but only in marketing copy. ElevenLabs Scribe, OpenAI, Gemini 3.5 Transcribe, Groq/Whisper, Mistral Voxtral, Gladia and Rev.ai expose only generic Arabic (`ar`/`ara`), or no locale at all. Gemini 3.5 Transcribe goes further and lists only `ar-EG`. AWS Transcribe has no Moroccan locale.

### Cited Findings
- **Microsoft Azure AI Speech:** `ar-MA` "Arabic (Morocco)" has ✅ for real-time, monolingual post-stream refinement and batch. It is also listed for Fast transcription and "Azure LLM Speech". Custom speech for ar-MA accepts labeled audio and plain text. ar-MA is *not* in multilingual post-stream refinement (only ar-BH, ar-EG and ar-SA are). The page lists 18 Arabic locales. The newer MAI-Transcribe-1.5/2 table uses language codes and lists only `ar`, with no ar-MA row. — [Azure language support](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/language-support?tabs=stt)
- **Google Cloud Speech-to-Text V2:** the supported-languages table has `ar-MA` rows for `chirp_3`, `long` and `short` in the `us` and `eu` regions. Only `long`/`short` appear in `global`. There are no `chirp_2` rows for ar-MA. Diarization is not listed for any ar-MA row. Word-level confidence is listed for `long`/`short` but not for `chirp_3`. Only the first 100k characters of the page were read. — [Google STT supported languages](https://docs.cloud.google.com/speech-to-text/docs/speech-to-text-supported-languages)
  - A localized (pt-BR) copy of the page showed ar-MA + chirp_3 in asia-northeast1 as well. — [Google STT languages (pt-br)](https://docs.cloud.google.com/speech-to-text/v2/docs/speech-to-text-supported-languages?hl=pt-br)
- **Google Gemini 3.5 Transcribe (Gemini API):** the model page's language table does not list ar-MA. The only Arabic entry is `ar-EG`. The page says auto-detection "includes mid-session code-mixing". — [Gemini 3.5 Transcribe model page](https://aistudio.google.com/docs/models/gemini-3.5-transcribe)
- **Deepgram Nova-3 Arabic (blog, 2026-01-28):** supported codes are ar, ar-AE, ar-SA, ar-QA, ar-KW, ar-SY, ar-LB, ar-PS, ar-JO, ar-EG, ar-SD, **ar-MA**, ar-DZ, ar-TN, ar-IQ, ar-TD and ar-IR, with ar-MA grouped under Maghrebi. — [Deepgram Nova-3 Arabic](https://deepgram.com/learn/nova-3-arabic-speech-to-text-production-grade-stt)
  - Conflict: the 2026-01-27 changelog lists only the UAE, Saudi, Qatari, Kuwaiti, Syrian and Lebanese variants, so ar-MA availability should be verified with a test call. — [Deepgram changelog 2026-01-27](https://developers.deepgram.com/changelog/2026/1/27)
- **Speechmatics:** the Arabic page lists "Maghrebi (Moroccan, Algerian, Tunisian)" among supported dialects. Its "high-accuracy" bullet names only MSA, Gulf, Egyptian and Levantine. It states no language code beyond Arabic, and it describes code-switching only for Arabic–English (Arabic–French is not mentioned). — [Speechmatics Arabic](https://www.speechmatics.com/speech-to-text/arabic)
- **AssemblyAI:** the Arabic page lists "Maghrebi (including Moroccan)" and claims "Accurate Arabic transcription across every dialect". It gives no per-model dialect breakdown. Code-switching is supported on AssemblyAI-STT-3.7 and its realtime variants, but not on Universal-2. — [AssemblyAI Arabic](https://www.assemblyai.com/languages/arabic)
- **ElevenLabs Scribe v2/v3:** the docs say "90+ languages", including Arabic (`ara`). Moroccan Arabic, Darija and `ary` do not appear. Scribe v1 no longer appears in the docs or on the pricing page. — [ElevenLabs STT docs](https://elevenlabs.io/docs/overview/capabilities/speech-to-text)
- **OpenAI:** `gpt-transcribe` (the recommended model) accepts ISO 639-1 codes, selected ISO 639-3 codes and `zh-*` locales, and rejects unsupported codes. The doc page has no dialect-level Arabic. gpt-4o-transcribe, gpt-4o-mini-transcribe, whisper-1 and gpt-4o-transcribe-diarize are marked **deprecated, shutdown 2027-02-26**. — [OpenAI STT guide](https://developers.openai.com/api/docs/guides/speech-to-text)
  - `gpt-transcribe` supports "multiple language hints for... multilingual audio, and code-switching". — [OpenAI gpt-transcribe model page](https://developers.openai.com/api/docs/models/gpt-transcribe)
- **AWS Transcribe:** the only Arabic locales are `ar-AE` (Gulf) and `ar-SA` (MSA). There is no ar-MA. — [AWS Transcribe supported languages](https://docs.aws.amazon.com/transcribe/latest/dg/supported-languages.html)
- **Groq:** hosts `whisper-large-v3` and `whisper-large-v3-turbo`. The `language` parameter takes ISO-639-1 codes, so the finest Arabic setting is `ar`. — [Groq STT docs](https://console.groq.com/docs/speech-to-text)
- **Gladia:** Solaria advertises "100+ languages" with per-word language labels and code-switching. No source found covers Arabic dialects. — [Gladia code-switching](https://www.gladia.io/product/audio-intelligence/code-switching)
- **Rev.ai:** a 2021 Rev blog post added Arabic among 26 languages (pre-2025, possibly stale). A third-party review says Reverb is "optimized for English audio". — [Rev blog 2021](https://www.rev.com/blog/product-features/introducing-global-voice-recognition-rev-ai-in-26-more-major-world-languages); [Sonix review of Rev](https://sonix.ai/resources/rev-review-pricing/amp/)
- **Mistral Voxtral:** no source confirms an Arabic or Darija locale in the Voxtral Transcribe API. One source says word-level timestamps cover "13 languages" but doesn't list them. — [Mistral Voxtral Transcribe 2](https://mistral.ai/news/voxtral-transcribe-2); [Mistral audio docs](https://docs.mistral.ai/capabilities/audio/speech_to_text)
- **Morocco + Mistral open Darija model:** around 2026-09-29/30, Morocco's Ministry of Digital Transition and Mistral released open-source Darija tools. These are a dialect classifier and an ASR model "built on Mistral's Voxtral technology" that handles Arabic/French/English switching mid-sentence. The coverage gave no benchmark numbers, license or API availability. — [Middle East AI News, 2026-09-30](https://www.middleeastainews.com/p/morocco-mistral-partnership-releases); [iAfrica](https://iafrica.com/morocco-releases-first-open-source-darija-ai-tools-from-mistral-partnership/)
- **MENA / Moroccan providers:**
  - Maqsam (Jordan) launched a dialect-oriented Arabic ASR engine. It claims to beat Google and Microsoft, but there is no Darija-specific claim. — [Maqsam newsroom](https://maqsam.com/newsroom/maqsam-introduces-arabic-speech-recognition)
  - Awale (awale.ma) describes itself as an "AI-powered platform" for Moroccan Darija speech-to-text. No public API or pricing was found. — [Awale](https://awale.ma/)
  - Searches for "Lahjati" and "Kalam" returned no Darija STT API. — (search, 2026-11-25)

### Inferences
- An explicit `ar-MA` code (Azure, Google, Deepgram) does not mean the model was trained on Darija. The only Darija-specific evidence (Q2) actually favours ElevenLabs and Gemini, which expose only generic Arabic.
- For a YouTube Darija+French pipeline, the shortlist would be ElevenLabs Scribe v2/v3, Gemini (3.5 Transcribe or 2.5/3.x Pro/Flash via prompting), gpt-transcribe, Azure ar-MA and Google Chirp 3 ar-MA. Deepgram ar-MA and Speechmatics Maghrebi are worth a test. AWS has no Moroccan locale.

### Gaps
- Exact ar-MA availability per region for Chirp 3 (the page was truncated). Whether the Azure MAI-Transcribe models handle Darija at all.
- Whether the new Morocco/Mistral Voxtral Darija model is hosted on the Mistral API, and under what name.
- No information on Gladia or Rev.ai Arabic dialect handling. No verified MENA startup offers a self-serve Darija API.

## Q2. Published quality numbers on Darija/Moroccan (WER/CER): vendor-reported vs independent

### Takeaway
No independent head-to-head WER benchmark of commercial APIs on Moroccan Darija was found. The best evidence is indirect:
- Almieyar (independent): gpt-4o-transcribe has the lowest Maghrebi WER of the systems tested (34.9%), but no ElevenLabs, Google, Azure or Deepgram results are included.
- A qualitative Darija comparison by the AtlasIA/MoulSot team (independent): Gemini 2.5 Flash and ElevenLabs Scribe were closest to the reference; GPT-4o distorted colloquial Darija.
- Vendor and general leaderboards are English- or generic-Arabic-only.

Expect WER in the ~35–50% range on spontaneous Darija, even for the best systems.

### Cited Findings
- **[Independent] Almieyar** (arXiv 2609.35564, ~Sep 2026): 17 dialects, ~13.7 h total; Maghrebi 3.8 h; newly collected speech, so unseen by models.
  - It evaluates 12 zero-shot systems. The only closed API is GPT-4o-transcribe; open models include Voxtral-Mini-4B, Fanar-STT-LF, Whisper-Large-v3 and others.
  - ElevenLabs, Google, Azure, Gemini and Deepgram were **not** evaluated.
  - Overall WER/CER: GPT-4o-transcribe 34.9/16.5; Voxtral-Mini-4B 41.1/20.6; Fanar 45.9/21.0; Whisper-L-v3 49.5/29.0.
  - **Maghrebi family WER/CER:** GPT-4o-transcribe 34.9/15.7; Voxtral-Mini-4B 38.8/16.5; Fanar 50.4/23.0; Whisper-L-v3 50.0/28.2.
  - **Moroccan only** (open models; GPT-4o-transcribe not in this table), WER/CER: Voxtral-Mini-4B 48/22; Fanar 53/26; Whisper-Medium 69/43; Whisper-L-v3 71/42; SeamlessM4T-v2 73/53.

  — [Almieyar (arXiv HTML)](https://arxiv.org/html/2609.35564)
- **[Independent, qualitative] MoulSot blog** (AtlasIA, 2026-05-05): 101 DODa_audio Darija clips vs human-verified transcripts. Tested Gemini Flash, gpt-4o-transcribe, ElevenLabs `scribe_v1` and Gemini 2.5 Flash. No WER was published.
  - Script: GPT-4o and ElevenLabs sometimes transliterated Darija into Latin script ("اش بان ليك" became "Isbellik?" / "Jbal-lik?"). Gemini consistently output Arabic script.
  - Vocabulary: GPT-4o distorted colloquial phrases ("طبعا راه مكتئب" became "طبعا رهمك تائب").
  - Overall: Gemini 2.5 Flash and ElevenLabs Scribe were closest to ground truth. The team chose Gemini 2.5 Pro (Batch API) to transcribe its 80 h corpus, with a prompt telling it not to transliterate French/English words.

  — [HF blog: Building MoulSot](https://huggingface.co/blog/abdeljalilELmajjodi/moulsot)
- **[Independent, not Moroccan] Code-switching benchmark** (arXiv 2605.19069, May 2026): Egyptian and Saudi Arabic code-switched with English. ElevenLabs Scribe v2 had the lowest WER, 13.2% overall, among five commercial systems that include gpt-4o-transcribe and Chirp 3. Chirp 3 was worse on Saudi than on Egyptian. — [arXiv 2605.19069](https://arxiv.org/abs/2605.19069)
- **[Independent, speech understanding, not ASR] PolySpeech-100** (arXiv 2606.01016): reports Moroccan Arabic (ary) as "the hardest challenge". Gemini kept 70.25% while most other models collapsed; GPT-Audio-mini scored 33.75%. — [PolySpeech-100](https://arxiv.org/pdf/2606.01016) (via search snippet; not fully read)
- **[Independent, general] Artificial Analysis AA-WER v2.2** (non-streaming): Scribe v3 1.95%, MAI-Transcribe-2 2.04%, Voxtral Small Transcribe 3 2.09%, Scribe v2 2.18%, AssemblyAI-STT-3.7 2.51%, Gemini 3.5 Transcribe 2.60%, Azure Speech 09-2026 2.83%, GPT Transcribe 3.31%, GPT-4o Transcribe 3.96%, Speechmatics Enhanced 4.05%, Chirp 3 4.32%, Groq Whisper L-v3 Turbo 4.62%, Deepgram Nova-3 5.18%. There is **no Arabic or per-language breakdown**; the datasets are AgentTalk, VoxPopuli and Earnings22. — [Artificial Analysis STT](https://artificialanalysis.ai/speech-to-text/non-streaming)
- **[Vendor] Speechmatics Arabic WER table** (dataset unnamed): Speechmatics 4.5%, Whisper 6.2%, AssemblyAI 6.5%, Deepgram 7.7%, Amazon 8.3%, Microsoft 10.4%. No Moroccan figure. — [Speechmatics Arabic](https://www.speechmatics.com/speech-to-text/arabic)
- **[Vendor] Deepgram:** claims Nova-3 Arabic has the "lowest WER across Gulf, MSA, Egyptian, and Levantine" and "up to ~40% lower" WER. Maghrebi is not named in the claim, and no per-dialect numbers appear in the text. — [Deepgram Nova-3 Arabic](https://deepgram.com/learn/nova-3-arabic-speech-to-text-production-grade-stt)
- **[Self-reported open models, for context]**
  - MoulSot v0.3 (Qwen3-ASR-1.7B fine-tune): WER 38.99 on its own test set.
  - VoxaPlus (60M): Darija WER 36.87 on the MoulSot test set, where its teacher moulsot.v0.3 scored 34.35. A "Voxtral-Arabic" model is cited as one of its teachers.
  - Cohere-Transcribe Darija LoRA: 17.4 WER on 114 clips.

  These use different test sets and are not comparable. — [MoulSot v0.3 card](https://huggingface.co/01Yassine/moulsot.v0.3); [VoxaPlus card (search snippet)](https://huggingface.co/Nmaghura/VoxaPlus); [cohere-transcribe-darija](https://huggingface.co/01Yassine/cohere-transcribe-darija)
- **[Academic, older]** Whisper fine-tuning study: 15.59% WER / 4.15% CER for Whisper in clean conditions vs 10.64/2.22 for the authors' model. MDVC corpus (YouTube-sourced): 9% WER after wav2vec2 fine-tuning. These come from single in-domain test sets. — [ResearchGate: Enhancing ASR for Darija](https://www.researchgate.net/publication/398517421_Enhancing_Automatic_Speech_Recognition_for_Moroccan_Darija_Using_Transformer_Models); [MDVC corpus](https://ijeecs.iaescore.com/index.php/IJEECS/article/view/35709)

### Inferences
- On present evidence, the strongest commercial candidates for Darija are ElevenLabs Scribe (v2/v3), Gemini (2.5 Pro/Flash or 3.5 Transcribe) and OpenAI gpt-transcribe/gpt-4o-transcribe.
  - gpt-4o-transcribe is the only one with an independent Maghrebi WER.
  - ElevenLabs and Gemini have only qualitative Darija evidence, though ElevenLabs leads the independent Egyptian/Saudi code-switching benchmark.
  - gpt-transcribe is newer than gpt-4o-transcribe and ranks better on AA. No Darija data exists for it.
- Mistral Voxtral-Mini-4B is the best *open* model on Moroccan in Almieyar (48% WER). This suggests the Voxtral API models are worth testing. Inference only: the Almieyar model is the open checkpoint, not necessarily the API model.
- Given the absence of a direct benchmark, the developer should run a small internal eval: about 30–60 minutes of their own YouTube Darija with hand-corrected references, covering Scribe v3, gpt-transcribe, Gemini 3.5 Transcribe / 2.5 Pro, Azure ar-MA, Chirp 3 ar-MA and Deepgram ar-MA. The 20-utterance Arabizi benchmark (abnajlae/darija-asr-benchmark-6speaker) uses Latin-script references, so it is less useful for Arabic-script output. — [HF dataset](https://huggingface.co/datasets/abnajlae/darija-asr-benchmark-6speaker)

### Gaps
- No independent WER found for ElevenLabs, Azure ar-MA, Google Chirp 3 ar-MA, Deepgram ar-MA, Speechmatics, AssemblyAI, Gladia or Gemini on Moroccan Darija.
- The Almieyar per-dialect table omits GPT-4o-transcribe for Moroccan.
- ElevenLabs' own per-language accuracy table (Arabic WER) was not retrieved.
- No Moroccan developer forum reports were found.

## Q3. Pricing, limits, batch/streaming, timestamps, diarization, language ID/code-switching, privacy

### Takeaway
For 10–90 min files with word and segment timestamps, the most practical options are:
- **ElevenLabs Scribe v2/v3:** $0.20/h, files up to 5 GB / 15 h, word timestamps, 32-speaker diarization.
- **Gemini 3.5 Transcribe:** ~$0.30/h blended; 1 h per request, but only **30 min** with word timestamps or diarization.
- **gpt-transcribe:** $0.27/h; 25 MB upload cap, so chunking is needed.
- **Azure ar-MA batch or fast transcription:** price not retrievable as USD; AA estimates ~$0.36/h.
- **Google Chirp 3 ar-MA:** ~$0.96/h; BatchRecognize capped at **20 min** with word timestamps.
- **Groq Whisper:** cheapest at $0.04–0.111/h, with word and segment timestamps, but generic Whisper quality on Darija is poor (~70% WER for open Whisper-L-v3 on Moroccan in Almieyar).

### Cited Findings
**ElevenLabs Scribe**
- **Price:** Scribe v3 and v2 batch are $0.20/h; v3 Live and v2 Realtime are $0.22/h. Keyterm prompting costs +$0.05/h. The free tier includes 4.5 h batch and 2.5 h realtime. Billing is per second. Scribe v1 is no longer listed. — [ElevenLabs API pricing](https://elevenlabs.io/pricing/api)
- **Limits and features:** files up to 5 GB and 15 h; word-level start/end timestamps; diarization up to 32 speakers; `language_code` + `language_probability` in the output; entity detection; up to 1,000 batch keyterms. Silence is billed. — [ElevenLabs STT docs](https://elevenlabs.io/docs/overview/capabilities/speech-to-text)
- **Privacy:** Zero Retention Mode (`enable_logging=false`) covers the STT endpoints but is "available to select enterprise customers" only. — [ElevenLabs Zero Retention Mode](https://elevenlabs.io/docs/eleven-api/resources/zero-retention-mode)

**OpenAI**
- **gpt-transcribe:** $0.0045/min ($0.27/h). Streaming is supported via `/v1/audio/transcriptions` and realtime transcription sessions. It accepts keywords and language hints. — [OpenAI gpt-transcribe](https://developers.openai.com/api/docs/models/gpt-transcribe)
- **Older models:** whisper-1 is $0.006/min ($0.36/h). The per-minute figures for the gpt-4o-* models are OpenAI estimates because they bill per token. — [Activepieces Whisper pricing 2026](https://www.activepieces.com/blog/openai-whisper-api-pricing-per-minute-rates-2026.md)
- **AA price estimates:** GPT-4o Transcribe $6.00/1000 min, GPT-4o-mini $3.00/1000 min, GPT Transcribe $4.50/1000 min. — [Artificial Analysis](https://artificialanalysis.ai/speech-to-text/non-streaming)
- **Limits:** uploads are capped at **25 MB**, so longer audio must be compressed or chunked.
- **Timestamps and diarization:** word-level `timestamp_granularities` are documented only for `whisper-1`; the docs list no timestamps for gpt-transcribe or the gpt-4o models. Diarization is only available on `gpt-4o-transcribe-diarize` (deprecated, shutdown 2027-02-26).
- **Language output:** gpt-transcribe returns detected languages in its JSON.

  — [OpenAI STT guide](https://developers.openai.com/api/docs/guides/speech-to-text)

**Google Cloud STT (Chirp 3)**
- **Endpoints:** requires regional endpoints such as `us` or `eu`, not `global`.
- **Timestamps:** word time offsets in Recognize and BatchRecognize; utterance timestamps only in streaming.
- **Diarization and language ID:** diarization in Recognize/BatchRecognize; `language_codes=["auto"]` for auto-detection.
- **Duration limits:** Recognize is meant for <1 min. BatchRecognize handles ~1 min–1 h, but **only up to 20 min when word timestamps are enabled**.

  — [Chirp 3 model docs](https://docs.cloud.google.com/speech-to-text/v2/docs/chirp_3-model)
- **Price:** AA estimates Chirp 3 at $16.00/1000 min (~$0.96/h). — [Artificial Analysis](https://artificialanalysis.ai/speech-to-text/non-streaming)
  - The official pricing page could not be read. Cached copies show the Standard tier at $0.016/min for the first 500k min, with a cheaper Dynamic Batch tier (a 2023 blog post claimed it was 75% cheaper; pre-2025, flagged). — [Google STT pricing](https://cloud.google.com/speech-to-text/pricing); [Google blog 2023](https://cloud.google.com/blog/products/ai-machine-learning/google-cloud-speech-to-text-v2-api)

**Google Gemini**
- **Gemini 3.5 Transcribe** (latest update Aug 2026):
  - Price: audio input $2.00 per 1M tokens (~$0.003/min) and output $12.00 per 1M tokens (~$0.002/min), blended ~$0.005/min (~$0.30/h). There is a free tier.
  - Duration: files up to 1 h per request, or **30 min if diarization or word timestamps are enabled**. Live streaming is limited to 10 min per session.
  - Timestamps: word timestamps are file-only and "degrade transcription accuracy".
  - Diarization: up to 8 speakers (3+ speakers is experimental).
  - Language ID and code-switching: auto-detect includes code-mixing.
  - Languages: only `ar-EG` is listed for Arabic.

  — [Gemini 3.5 Transcribe](https://aistudio.google.com/docs/models/gemini-3.5-transcribe)
- **General Gemini models (prompted transcription):**
  - Duration: up to 9.5 h of audio per prompt at 32 tokens per second of audio.
  - Size: inline requests up to 20 MB; the Files API is for larger files.
  - Timestamps: MM:SS references only; no word-level timestamps documented.

  — [Gemini audio docs](https://aistudio.google.com/docs/audio)

**Microsoft Azure**
- **ar-MA modes:** supported for real-time, batch, fast transcription and LLM Speech. — [Azure language support](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/language-support?tabs=stt)
- **Pricing page:** shows per-hour categories (Real-time, Fast, Batch, MAI-Transcribe-2, MAI-Transcribe-1.5), but dollar values rendered as "$-". Other notes on the page:
  - MAI-Transcribe-2 is at a promotional price until 2026-12-31.
  - The free tier gives 5 h/month of real-time transcription; batch is not included.

  — [Azure Speech pricing](https://azure.microsoft.com/en-us/pricing/details/speech/)
- **AA estimates:** Azure Speech 09-2026 at $6.00/1000 min (~$0.36/h); MAI-Transcribe-2 at $1.67/1000 min (~$0.10/h), but MAI does not list ar-MA. — [Artificial Analysis](https://artificialanalysis.ai/speech-to-text/non-streaming)

**AWS Transcribe**
- Batch and streaming exist for ar-AE and ar-SA only; there is no ar-MA. — [AWS Transcribe languages](https://docs.aws.amazon.com/transcribe/latest/dg/supported-languages.html)

**Deepgram**
- Nova-3 ar-MA is documented, and keyterm prompting works for Arabic. Arabic transcripts come back without diacritics.
- New accounts get $200 in credit. The Arabic page lists no per-minute price.

  — [Deepgram Nova-3 Arabic](https://deepgram.com/learn/nova-3-arabic-speech-to-text-production-grade-stt)
- AA estimates Nova-3 at $4.30/1000 min (~$0.26/h). — [Artificial Analysis](https://artificialanalysis.ai/speech-to-text/non-streaming)

**Speechmatics**
- **Features:** batch and real-time; diarization; word-level timestamps (character-level per the FAQ); $100 starter credit. — [Speechmatics Arabic](https://www.speechmatics.com/speech-to-text/arabic)
- **Price:** sources conflict. The vendor site says "from $0.12/h" in one place and "$0.24/h" in another, with 10 h/month free on the cheapest model. — [Speechmatics pricing](https://www.speechmatics.com/pricing)
  - AA lists Enhanced at $12.50/1000 min (~$0.75/h) and Melia at $4.00/1000 min. — [Artificial Analysis](https://artificialanalysis.ai/speech-to-text/non-streaming)
  - Soniox (a competitor) says Speechmatics requires preselecting one language per request. — [Soniox vs Speechmatics](https://soniox.com/compare-stt/soniox-vs-speechmatics/arabic)

**AssemblyAI**
- **Arabic prices:** AssemblyAI-STT-3.7 $0.21/h; Universal-2 $0.15/h; STT-3.7-Realtime $0.30/h.
- **Features:** diarization for 10+ speakers. Code-switching is on STT-3.7, not Universal-2.

  — [AssemblyAI Arabic](https://www.assemblyai.com/languages/arabic)

**Groq**
- **Price:** whisper-large-v3-turbo ~$0.04/h; whisper-large-v3 ~$0.111/h. The minimum billed length is 10 s.
- **Size limits:** 25 MB on the free tier and 100 MB on the dev tier; larger files can be passed by URL.
- **Timestamps:** `timestamp_granularities[]` accepts `segment` and/or `word`, with `verbose_json`.
- **Prompt and language:** prompts are limited to 224 tokens; `language` takes ISO-639-1.

  — [Groq STT docs](https://console.groq.com/docs/speech-to-text)

**Mistral Voxtral**
- **Price:** Voxtral Mini Transcribe V2 is $0.003/min ($0.18/h); Voxtral Realtime is $0.006/min. — [Mistral Voxtral Transcribe 2](https://mistral.ai/news/voxtral-transcribe-2)
- **Features:** word-level timestamps, diarization and context biasing on batch. — [Mistral audio docs](https://docs.mistral.ai/capabilities/audio/speech_to_text)
- **Newer models:** AA lists Voxtral Small Transcribe 3 at $4.00/1000 min and Mini Transcribe 3 at $3.50/1000 min. — [Artificial Analysis](https://artificialanalysis.ai/speech-to-text/non-streaming)

**Gladia**
- **Price:** sources conflict. The pricing page (updated 2026-11-03) lists €0.16/h async (Solaria-3) and €0.68/h real-time in EUR. Other pages show $0.61/h async and $0.75/h real-time. — [Gladia pricing](https://www.gladia.io/pricing.md)
- **Features:** word timestamps are included; per-word language codes enable code-switching. — [Gladia code-switching](https://www.gladia.io/product/audio-intelligence/code-switching)

**Rev.ai**
- A third-party review reports Reverb at $0.20/h and Reverb Foreign Language at $0.30/h. The capture date is unknown. — [Sonix review](https://sonix.ai/resources/rev-review-pricing/amp/)

**Code-switching and script (Darija + French)**
- GPT-4o and ElevenLabs Scribe v1 sometimes romanized *Darija* words. Gemini kept Arabic script. MoulSot had to prompt Gemini explicitly to keep French/English words in their original (Latin) script. — [MoulSot blog](https://huggingface.co/blog/abdeljalilELmajjodi/moulsot)
- Arabic–French code-switching is explicitly claimed by Gemini 3.5 Transcribe (generic "code-mixing") and by the Morocco/Mistral Darija Voxtral model. Speechmatics' Arabic page mentions only Arabic–English. — [Gemini 3.5 Transcribe](https://aistudio.google.com/docs/models/gemini-3.5-transcribe); [Middle East AI News](https://www.middleeastainews.com/p/morocco-mistral-partnership-releases); [Speechmatics Arabic](https://www.speechmatics.com/speech-to-text/arabic)

### Inferences
- **Cost for 90 min of audio** at list prices:

  | Provider | Cost |
  |---|---|
  | ElevenLabs Scribe | ~$0.30 |
  | gpt-transcribe | ~$0.41 |
  | Gemini 3.5 Transcribe | ~$0.45 |
  | Mistral Voxtral Mini V2 | ~$0.27 |
  | Groq Whisper-L-v3 | ~$0.17 |
  | Chirp 3 (AA estimate) | ~$1.44 |

  Cost is not a deciding factor at small-developer volumes; quality on Darija is.
- **Chunking:** OpenAI (25 MB), Groq free tier (25 MB), Chirp 3 with word timestamps (20 min) and Gemini 3.5 Transcribe with timestamps (30 min) all need chunking for 60–90 min podcasts. ElevenLabs (5 GB / 15 h) can take a full YouTube audio file in one call.
- **Segment-level timestamps:** for providers that return only word timestamps (ElevenLabs, Chirp 3), build segments by grouping words on pauses or punctuation. Groq/Whisper `verbose_json` returns segments natively.
- **Privacy:** default retention applies on the self-serve tiers of ElevenLabs. True zero retention is enterprise-only there.

### Gaps
- Official USD prices for Azure Speech (the page rendered "$-") and Google STT V2/Chirp 3 (the page did not render). AA estimates were used instead.
- Max file size and duration for gpt-transcribe beyond the 25 MB upload cap, and whether gpt-transcribe returns word or segment timestamps. The docs page did not say.
- Data retention and training-use policies for OpenAI, Google, Azure, Deepgram, AssemblyAI, Gladia and Groq were not retrieved in this pass.
- Deepgram's official Arabic per-minute price, and Speechmatics' reconciled price.
- Rev.ai's current official Arabic support.
