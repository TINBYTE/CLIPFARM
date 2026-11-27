# Pre- and post-processing pipeline around ASR for Moroccan Darija YouTube audio (subtitles for short vertical clips, CPU-only, late 2026)

Context for the report writer: these are the stages that sit around the ASR model. The target is Arabic-script subtitles on short vertical clips, produced on a CPU-only Intel i5 with 32 GB RAM. Where no Darija-specific evidence was found, the closest Arabic or general Whisper evidence is cited and the gap is flagged. Baseline: zero-shot Whisper large-v3 scores about 83-87% WER on Moroccan TV speech from YouTube ([Casablanca, arXiv 2410.04527](https://arxiv.org/html/2410.04527v1)), so the choice of model matters far more than any pre- or post-processing step. The other research notes cover model choice.

## 1. Audio pre-processing (16 kHz mono, loudness, speech/music separation with Demucs/UVR)

### Takeaway
Resampling to 16 kHz mono is required anyway, since Whisper-family front-ends resample internally. Source separation does not reliably help. In lyrics benchmarks it sometimes lowers Whisper WER (mainly fewer substitutions with a high-quality separator) and sometimes makes it substantially worse, and separation artifacts can trigger hallucinations. On CPU, Demucs costs about 1.5x the audio duration. Use it only as an optional step for clips with loud background music, and preferably only to compute VAD boundaries, not as the audio fed to ASR.

### Cited Findings
- Whisper large-v2 (faster-whisper, beam 5, language given) on lyrics, short-form WER: Jam-ALT mix 20.99 vs Demucs `mdx` 21.17 vs `mdx_extra` 21.08. MUSDB-ALT mix 23.59 vs `mdx` 23.98 vs `mdx_extra` 20.00. In other words, little or no benefit on Jam-ALT and a gain only with the better separator on MUSDB-ALT, where the gain comes mostly from fewer substitutions — [Exploiting Music Source Separation for ALT with Whisper, arXiv 2506.15514](https://arxiv.org/html/2506.15514v1)
- Same paper: `mdx_extra` was trained on the MUSDB18 test songs, so MUSDB-ALT gains are likely optimistic. Separation artifacts can trigger hallucinations (insertion bursts). An RMS-energy VAD computed on the separated vocals cut long hallucination bursts (IR10) on the original mix from 1.31 to 0.35 and gave the best long-form WER (20.35 on Jam-ALT using the original mix with vocal-derived boundaries) — [arXiv 2506.15514](https://arxiv.org/html/2506.15514v1)
- Recommended configuration in that paper: use `mdx_extra` rather than `mdx`. For long-form audio, derive segment boundaries from the separated vocals with RMS-VAD (onset/offset threshold 0.1, minimum silence 1 s, maximum segment 30 s), then transcribe the original mix or the vocals using those boundaries — [arXiv 2506.15514](https://arxiv.org/html/2506.15514v1)
- The Jam-ALT benchmark found that feeding isolated vocals (+Demucs) "tends to substantially degrade the results" (exception: large-v2 on English) — [Lyrics Transcription for Humans, arXiv 2408.06370](https://arxiv.org/pdf/2408.06370) (via search snippet)
- Demucs on CPU: "processing time should be roughly equal to 1.5 times the duration of the track". `htdemucs` is the default. `htdemucs_ft` takes about 4x longer for a possible slight gain. `--two-stems=vocals` is not faster and does not use less memory because it mixes the stems after full separation. Hybrid Transformer models support a maximum `--segment` of 7.8 s. The author has left Meta and is "not actively working on Demucs anymore" — [Demucs README](https://github.com/adefossez/demucs)
- A faster-whisper issue reports that near-silent audio passes Silero VAD. A commenter suggests adding a volume/energy filter alongside VAD to cut hallucinations — [faster-whisper issue #843](https://redirect.github.com/SYSTRAN/faster-whisper/issues/843) (via search snippet)

### Inferences
- For Darija vlogs and podcasts with background music, a practical CPU policy is to run separation only when a cheap music detector fires (or when the user toggles it). Use the separated vocals to compute VAD/segment boundaries, then transcribe the original mix within those boundaries, following the 2506.15514 recipe. A 60 s clip costs about 90 s extra on CPU with htdemucs.
- Loudness normalization (e.g. ffmpeg `loudnorm` or `dynaudnorm`) is cheap and mainly helps VAD thresholds behave consistently across videos. No study measuring its effect on Whisper WER was found.
- UVR/MDX-Net vocal models (via `audio-separator`) are a lighter alternative to Demucs, but no WER or CPU-cost evidence was found for them in this session.

### Gaps
- No study found that measures the effect of source separation on Arabic or Darija speech ASR (as opposed to sung lyrics) with background music. Speech over music in vlogs differs from singing, so the lyrics results are only a proxy.
- No measured WER effect of loudness normalization on Whisper.
- No CPU benchmarks found for UVR/MDX-Net ONNX models.

## 2. Voice activity detection and chunking (Silero, pyannote, faster-whisper built-in VAD)

### Takeaway
Silero VAD is the single most effective hallucination mitigation measured. On speech mixed with non-speech noise it cut Whisper large-v3 WER from about 105% to 8%, and the detected hallucination rate from about 21% to 0.2%. Combined with delooping and Bag-of-Hallucinations removal, WER fell to 6.5%. Hallucinations rise sharply when non-speech stretches approach or exceed Whisper's 30 s window. faster-whisper's built-in Silero VAD is conservative by default (it only removes silences longer than 2 s), and the README suggests `min_silence_duration_ms=500` for tighter cuts.

### Cited Findings
- Barański et al. 2025 (Whisper large-v3, English): on 301,317 non-speech files, 40.3% produced hallucinations (9.1% of them looping). Test-set WER (two noise conditions): no processing 104.8 / 112.0; beam size 1: 107.2 / 112.3; silence threshold 20 s: 39.8 / 53.7; WebRTC VAD: 68.3 / 75.4; **Silero VAD: 8.0 / 10.8**; delooping + BoH: 17.1 / 21.1; **Silero VAD + delooping + BoH: 6.5 / 9.4**. Silero VAD reduced the detected hallucination rate from about 21% to 0.2%. Beam size had almost no effect — [Investigation of Whisper ASR Hallucinations Induced by Non-Speech Audio, arXiv 2501.11378](https://arxiv.org/html/2501.11378v1)
- Same paper: hallucination rates rose noticeably for non-speech augmentations longer than 30 s (Whisper's window). At 30 s, about 44.5% / 46.1% of files had detected hallucinations. "No single method fully prevents these errors" — [arXiv 2501.11378](https://arxiv.org/html/2501.11378v1)
- Silero VAD v5 achieves only 61% utterance-level accuracy at rejecting non-speech on ESC-50 environmental sounds, so VAD alone cannot remove all non-speech. Calm-Whisper (head-masking fine-tune) reports over 80% reduction in non-speech hallucination with less than 0.1% WER degradation on LibriSpeech — [Calm-Whisper, arXiv 2505.12969](https://arxiv.org/html/2505.12969v1) (via search snippet)
- WhisperX-style VAD preprocessing (cut and merge into chunks of up to 30 s) is reported to reduce hallucination and repetition on long-form benchmarks — [Calm-Whisper, arXiv 2505.12969](https://arxiv.org/html/2505.12969v1) (via search snippet)
- faster-whisper: `vad_filter=True` uses Silero VAD; "The default behavior is conservative and only removes silence longer than 2 seconds"; customize via `vad_parameters=dict(min_silence_duration_ms=500)`. VAD is enabled by default in `BatchedInferencePipeline` — [faster-whisper README](https://github.com/SYSTRAN/faster-whisper)
- A secondary guide gives faster-whisper's Silero defaults as threshold 0.5, minimum silence 2,000 ms, speech padding 400 ms, and warns that lowering the threshold too far drops quiet speech. Audio marked non-speech never reaches Whisper — [theneuralbase faster-whisper VAD guide](https://theneuralbase.com/faster-whisper/learn/intermediate/reducing-hallucinations-via-vad/) (secondary; verify against `vad.py`)
- Chunk length: for lyrics, grouping lines into samples near 30 s gave much lower WER than single lines (Jam-ALT mix 20.99 grouped vs 29.46 single lines) because of lost context — [arXiv 2506.15514](https://arxiv.org/html/2506.15514v1)
- An Arabic ASR study on the SADA corpus attributes poor Whisper results to its "proclivity ... to hallucinate and generate unbound text", noting the medium model hallucinates less than larger ones — [SADA Arabic ASR, arXiv 2508.12968](https://arxiv.org/pdf/2508.12968) (via search snippet)
- pyannote 3.1-based segmentation on an Apple M4, CPU only: RTF 1.84 at stride 1 and RTF 0.22 at stride 3 with unchanged DER (0.084 vs 0.083, AMI) — [arXiv 2606.08505](https://arxiv.org/html/2606.08505). pyannote is therefore much heavier than Silero for plain VAD.

### Inferences
- Recommended setup: Silero VAD (via faster-whisper `vad_filter=True` or WhisperX-style cut and merge) with `min_silence_duration_ms` of about 300-700 ms, `speech_pad_ms` of about 200-400 ms, and merged chunks of about 10-30 s. Avoid very short chunks, which lose context and hurt dialectal ASR, and chunks over 30 s. Silero runs on CPU in a fraction of real time (milliseconds per 30 ms frame, per Silero docs; not verified in this session), so its CPU cost is negligible next to ASR.
- For short clips (15-90 s), it is often cheaper and more accurate to transcribe the whole source segment once (with VAD) and slice the words by timestamp than to re-transcribe each clip separately. That keeps the context and avoids edge hallucinations at clip boundaries.
- Use `condition_on_previous_text=False` to break repetition loops. This is reported as important on music-heavy audio in the lyrics benchmarks (search snippet for 2506.15514 and related work), and it is standard faster-whisper practice.

### Gaps
- No study found that measures the optimal VAD/chunk parameters specifically on Darija or Arabic dialect speech.
- No Arabic-specific faster-whisper GitHub issue on VAD tuning was found.

## 3. Language handling (forced "ar" vs auto-detect, French code-switching, prompts, hotwords)

### Takeaway
Force `language="ar"`. Auto-detect gives no advantage and risks the model switching into French or translating, and Whisper zero-shot does not output French words in Latin script anyway: in both auto and Arabic modes it transliterates them into Arabic script. Context prompting (feeding a first-pass transcript or retrieved similar sentences as the decoder prompt) is the only published prompting technique for Arabic dialects, reporting up to 9.2% relative WER reduction on dialectal speech. No study isolates the effect of a hand-written Darija vocabulary prompt on spelling or script.

### Cited Findings
- Casablanca (8 dialects including Moroccan, YouTube TV series): Whisper large-v3 on Moroccan, WER/CER 87.20/44.41 raw and 83.05/42.09 normalized; large-v2 88.55/46.57 and 84.52/44.02 — [Casablanca, arXiv 2410.04527](https://arxiv.org/html/2410.04527v1)
- Casablanca code-switching (598 Moroccan code-switched segments; North African dialects mix in French): pooled CS WER/CER 90.89/56.72 in auto mode. "Whisper failed to produce any code-switched words in all scenarios". In auto and Arabic modes it output French words transliterated into Arabic script, and in English mode it translated — [arXiv 2410.04527](https://arxiv.org/html/2410.04527v1)
- Without an explicit language parameter, Whisper often defaults to translating into English instead of transcribing code-switched speech (French-English benchmark, June 2026) — [ServiceNow-AI code-switching benchmark, HF blog](https://huggingface.co/blog/ServiceNow-AI/code-switching) (via search snippet)
- Whisper does not identify the language of each token accurately in code-switched speech, and research adds language-aware decoding or attention losses to fix this — [Adapting Whisper for Code-Switching, arXiv 2412.16507](https://arxiv.org/pdf/2412.16507); [arXiv 2312.08856](https://arxiv.org/pdf/2312.08856) (via search snippets)
- Talafha, Abu Alhassan and Abdul-Mageed (Nov 2025 / Jan 2026): context-aware prompting of Whisper without retraining (decoder prompting with first-pass transcripts or retrieved utterances, and encoder prefixing with speech synthesized in the speaker's voice) across nine Arabic conditions. Reported WER reductions are up to 22.3% on MSA and 9.2% on dialectal speech, and the method "significantly mitigat[es] hallucinations and speaker mismatch" — [Zero-Shot Context-Aware ASR for Diverse Arabic Varieties, arXiv 2511.18774](https://arxiv.org/abs/2511.18774v1)
- A Darija-specific 2026 model, Atlasia MoulSot v0.3 (fine-tune of Qwen3-ASR-1.7B, Apache-2.0), targets Darija/French/English/MSA code-switching and is called with `language="Arabic"`. It self-reports WER 38.99 / CER 12.58 vs ISMA 39.20 / 13.47 on an unnamed leaderboard, with the test sets unnamed. The card does not say whether French is written in Latin or Arabic script — [MoulSot v0.3 model card](https://huggingface.co/01Yassine/moulsot.v0.3)
- NADI 2026 has a code-switched Arabic ASR subtask, with parameter-efficient Whisper adaptations (Tunisian code-switching is the closest Maghrebi analogue found) — [Itgan at NADI 2026, arXiv 2610.09934](https://arxiv.org/pdf/2610.09934); [Whisperv3-tunisian-codeswitch](https://huggingface.co/oddadmix/Whisperv3-tunisian-codeswitch) (via search snippets)

### Inferences
- For subtitles, forcing "ar" plus a short `initial_prompt` written in Darija in Arabic script (e.g. a sentence that uses common Darija words such as واش، بزاف، دابا، كيفاش، ديال، مزيان) is a cheap way to bias the model toward Darija lexical spelling rather than MSA. This rests on how Whisper prompting works (the prompt is treated as previous-segment text and its style is imitated). It is not backed by a Darija-specific study. Keep the prompt short, because long prompts can be copied verbatim into the output on silence or noisy audio. That is a known failure mode reported in Whisper community discussions but not sourced in this session.
- faster-whisper also exposes a `hotwords` parameter (library API, not verified in this session) to bias toward names or brands. It is useful for channel or guest names on a recurring show.
- A two-pass "context prompting" recipe (transcribe once, then re-decode each chunk with the previous chunk's transcript as the prompt) is the evidence-backed variant (arXiv 2511.18774), but it doubles CPU cost.
- If French words must appear in Latin script, zero-shot Whisper will not do it (Casablanca). It needs either a code-switching fine-tune (MoulSot, NADI-style models) or LLM post-editing (section 5).

### Gaps
- The full text of arXiv 2511.18774 could not be parsed (compressed PDF), so per-dialect numbers (whether Moroccan is included), the prompt format and any copying risks are unverified.
- No controlled study found on how `initial_prompt` spelling choices change Whisper's Arabic dialect orthography or script.

## 4. Output script and normalization (Arabic script vs arabizi, CAMeL Tools, diacritics/tatweel, numbers)

### Takeaway
Produce Arabic-script output (that is what ASR models trained on Darija emit, and what the Arabic-script subtitle constraint requires). Apply light normalization only: Unicode NFKC, stripping tatweel and diacritics, and optionally unifying Alef forms. Do not apply evaluation-style normalization of teh marbuta or alef maksura to display text, because it makes subtitles look misspelled. Keep digits as Western digits (0-9), which is what Casablanca normalizes to. If a model or user input produces arabizi, Atlasia's seq2seq transliteration model and its ATAM dataset are the Darija-specific tools to convert it.

### Cited Findings
- Casablanca's scoring normalization: remove punctuation except % and @, strip diacritics, Hamzas and Maddas, convert Eastern Arabic numerals to Western ones, keep Latin characters for code-switched words — [arXiv 2410.04527](https://arxiv.org/html/2410.04527v1)
- CAMeL Tools `camel_tools.utils.normalize` provides `normalize_unicode` (NFKC by default, NFC when compatibility is off), `normalize_alef_maksura_ar` (ى→ي), `normalize_teh_marbuta_ar` (ة→ه) and `normalize_alef_ar` (أإآ→ا), with variants for Buckwalter, Safe Buckwalter, XML Buckwalter and HSB encodings — [CAMeL Tools normalize docs](https://camel-tools.readthedocs.io/en/latest/api/utils/normalize.html)
- Arabizi→Arabic for Darija: `atlasia/Transliteration-Moroccan-Darija`, a seq2seq model trained from scratch on ATAM (e.g. "kayn chi" → "كاين شي"). The card's code loads it from a `BounharAbdelaziz` namespace, so verify the repo ID — [atlasia/Transliteration-Moroccan-Darija](https://huggingface.co/atlasia/Transliteration-Moroccan-Darija); [atlasia/ATAM dataset](https://huggingface.co/datasets/atlasia/ATAM) (a modified version of the Darija Open Dataset, DODa)
- Other options: ArabiziKit (hybrid rule-based plus learned layer, handles digit letters such as 3=ع and 7=ح, 1,155-entry word table) — [arabizi-kit-model](https://huggingface.co/rabeeeehh/arabizi-kit-model); a rule-based weighted-Levenshtein Moroccan Arabizi→Arabic method — [Scientific African 2024](https://doaj.org/article/71af14d5a33c493b93156e06968737e1); DarijaBERT-arabizi is an encoder only, not a transliterator — [SI2M-Lab/DarijaBERT-arabizi](https://huggingface.co/SI2M-Lab/DarijaBERT-arabizi) (via search snippets)
- Dialectal Arabic has no standard spelling, so correct transcripts can differ from references, which inflates WER (e.g. Emirati WER 48.8-61.8% across 11 systems) — [Beyond WER: Failure Taxonomy of Streaming Dictation ASR, arXiv 2611.16919](https://arxiv.org/pdf/2611.16919) (via search snippet)

### Inferences
- Display normalization pipeline (cheap, pure Python): NFKC → remove tatweel (U+0640) → remove harakat (U+064B-U+0652, U+0670) → optionally `normalize_alef_ar` → map Eastern Arabic digits (٠-٩) to 0-9 → collapse whitespace and repeated punctuation. CAMeL Tools also has `camel_tools.utils.dediac.dediac_ar` for dediacritization (API known from the library, not shown on the fetched page).
- Social media in Morocco uses both arabizi and Arabic script. For burned-in subtitles aimed at a broad Moroccan audience, Arabic script is the safer default, with an optional arabizi rendering as a toggle. No survey of viewer preference was found.

### Gaps
- No source found that quantifies Moroccan social-media preference for Arabic script vs arabizi in subtitles.
- No accuracy benchmarks found for the Atlasia transliteration model or ArabiziKit.
- No Darija-specific number-formatting conventions found (e.g. "عشرين درهم" vs "20 درهم").

## 5. LLM post-correction of Darija transcripts while keeping timestamps

### Takeaway
Generative error correction (GER) with LLMs can reduce dialectal Arabic ASR errors, and one journal study reports gains for ASR plus LLM pairings across Arabic dialects. But LLMs also introduce new errors into transcripts that were already correct, and they tend to "MSA-ify" dialect. The safe pattern is constrained, segment-level correction: keep the segment IDs and timestamps outside the LLM, apply the correction only to low-confidence segments, and reject edits that change too much.

### Cited Findings
- An Islamic University Journal of Applied Sciences study paired ASR systems with LLMs for Arabic dialects, scaled the best pairing to the full test sets, scored with WER and semantic similarity distance, and concluded that LLM-based post-processing helps reduce recognition errors in dialectal Arabic. The specific numbers were not visible — [IU Journal of Applied Sciences, art. 289](https://jesc.iu.edu.sa/Main/Article/289) (via search snippet)
- Passing every ASR output to an LLM can introduce new errors into transcripts that were already correct. Confidence-score filtering (correcting only uncertain hypotheses) is proposed to limit this — [arXiv 2407.21414](https://arxiv.org/html/2407.21414v1) (via search snippet)
- A 2026 preprint studies how much LLM GER actually helps low-resource languages and tests whether data contamination inflates benchmark gains (it compares public vs non-public data) — [arXiv 2605.19711](https://arxiv.org/html/2605.19711) (via search snippet)
- Context-aware re-prompting of Whisper itself (no external LLM) yields up to 9.2% WER reduction on dialectal Arabic and reduces hallucinations — [arXiv 2511.18774](https://arxiv.org/abs/2511.18774v1)

### Inferences
- Practical design: send numbered segments (`[12] text`) as JSON, ask for the same IDs back, and forbid merging or splitting. Then compute the character-level edit ratio per segment and reject edits above a threshold (e.g. more than 30-40% CER change). Re-align words inside each segment proportionally, or with a CTC forced aligner, since word timestamps for changed words are lost.
- Risks: MSA-ification of Darija spellings, "correcting" French loanwords into Arabic equivalents, inventing content in segments that were inaudible, and cost and latency. On a CPU-only i5, a local LLM of about 7-8B (Q4) is feasible but slow, roughly a few tokens per second (not measured here). An API LLM is the realistic option if privacy allows.
- Use the LLM also for hallucination flagging (e.g. "does this segment look like a YouTube outro or credits line?") rather than only for rewriting.

### Gaps
- No published Darija-specific LLM post-correction results were found. The IU journal article's dialect list and numbers could not be verified.
- No practitioner report found on LLM correction of Darija subtitles with timestamps preserved.

## 6. Speaker diarization for Arabic (pyannote 3.x / community-1, NeMo) and its usefulness for clips

### Takeaway
For short vertical clips, diarization is optional. It is mainly useful for coloring speakers in podcast or interview clips, or for choosing reframing targets. pyannote community-1 is the current open pyannote pipeline and is described as clearly better than 3.1. No CPU RTF for community-1 was found. A pyannote 3.1 pipeline runs at about 1.8x real time on a modern laptop CPU at default stride, or about 0.22x with stride 3 and unchanged DER.

### Cited Findings
- pyannote `speaker-diarization-community-1` model card: "much better than speaker-diarization-3.1" — [HF model card](https://huggingface.co/pyannote/speaker-diarization-community-1) (via search snippet)
- speakrs (Rust port) benchmark: pyannote community-1 reaches 7.2% DER at about 32x real time on an RTX 4090, and 7.2% at about 24x on an Apple M4 Pro (MPS). No CPU figure is given — [speakrs wiki](https://github.com/avencera/speakrs/wiki) (via search snippet)
- pyannote 3.1-based pipeline, CPU only (Apple M4): stride 1 gives DER 0.084 at RTF 1.84, stride 3 gives DER 0.083 at RTF 0.22 (AMI) — [Fast and Robust On-Device Speaker Diarization, arXiv 2606.08505](https://arxiv.org/html/2606.08505)

### Inferences
- An Intel i5 is likely slower than an M4. Expect pyannote at default settings to take about 1-3x the audio duration on CPU, so run it only on the selected clip segments, not on full videos. Speaker embeddings are language-independent, so Arabic should not be a special weakness, though no Arabic-specific DER was found.

### Gaps
- No Arabic or Darija diarization benchmark found. NeMo Sortformer/MSDD CPU costs were not researched in this session.

## 7. Subtitle segmentation and RTL rendering (word timestamps, bidi with French, ffmpeg/libass shaping)

### Takeaway
Use word timestamps (faster-whisper `word_timestamps=True`) to cut short lines, about 1-2 lines of a few words each for vertical video. Render with ASS through libass built with HarfBuzz (complex shaper), using a font that actually contains Arabic glyphs (e.g. Noto Sans Arabic, Cairo, Tajawal). Missing HarfBuzz or an Arabic-less font (e.g. Arial in some builds) produces broken shaping or boxes.

### Cited Findings
- faster-whisper word timestamps: pass `word_timestamps=True`, then read `segment.words` (start, end, text) — [faster-whisper README](https://github.com/SYSTRAN/faster-whisper)
- libass uses FriBidi for bidi reordering and HarfBuzz for OpenType shaping. Without HarfBuzz, Arabic gets only basic shaping. An FFmpeg maintainer: "your ass library is missing harfbuzz, this cannot be fixed in FFmpeg". A working log shows "Shaper: FriBidi 1.0.13 (SIMPLE) HarfBuzz-ng 7.3.0 (COMPLEX)", and a user reports success with `shaping=complex` — [Arch bug FS#38249](https://bugs.archlinux.org/task/38249); [FFmpeg trac #8738](https://ffmpeg.org/pipermail/ffmpeg-trac/2020-June/054649.html); [FFmpeg-user "Text shaper in subtitle"](https://ffmpeg.org/pipermail/ffmpeg-user/2020-June/048961.html) (via search snippets)
- FFmpeg ticket #11566 (2025): a box artifact appears in the middle of Arabic words with Arial. It was closed as wontfix and retitled as a font-support issue — [FFmpeg trac #11566](https://ffmpeg.org/pipermail/ffmpeg-trac/2025-April/073389.html) (via search snippet)

### Inferences
- When mixing French (LTR) runs inside Arabic (RTL) lines, punctuation and numbers at run boundaries are where bidi errors show up. Common mitigations are to prefix each Arabic line with U+200F (RLM) or wrap the line in RLE/PDF (or RLI/PDI) marks, and to avoid ending a line on a Latin word plus punctuation. This follows the Unicode bidi algorithm, but no libass-specific source was found in this session.
- For karaoke-style word highlighting in ASS (`\k` tags) with Arabic, keep each word as a separate override block. Highlighting by character breaks shaping, because the joining context crosses override boundaries in some libass versions (unverified).
- Line splitting: break at pauses longer than about 300 ms or after about 3-5 words or about 25-35 characters for a 9:16 frame, and never split a word. Duration rules (e.g. at least 0.7 s on screen) are general subtitling practice, not sourced here.

### Gaps
- No source found that specifically tests libass with mixed Arabic/French lines.
- No Moroccan-specific subtitle style guide found.

## 8. Whisper hallucination patterns on Arabic and filters

### Takeaway
Whisper hallucinates YouTube-subtitle artifacts on silence, music and noise. In Arabic the canonical one is "ترجمة نانسي قنقر" ("translation by Nancy Qunqar", a credit line from fan subtitles), plus subscribe/thanks outros and repetition loops. The evidence-based mitigation stack is Silero VAD, then delooping, then Bag-of-Hallucinations (BoH) phrase removal. This reduced WER from about 105% to 6.5% in the English study. A custom Arabic BoH must be built, because the published one is English-only.

### Cited Findings
- On pure silence, Whisper outputs "ترجمة نانسي قنقر" in Arabic. The Norwegian equivalent is "Tekstet av Nicolai Winther" — [Kieran Healy, "The Sound of Silence" (Jul 2025)](https://kieranhealy.org/blog/archives/2025/07/22/the-sound-of-silence); [t3n](https://t3n.de/news/?p=1698611) (via search snippets; secondary)
- Top English non-speech hallucinations: "thank you" 24.76%, "thanks for watching" 10.32%, "so" 3.80%, "thank you for watching" 2.58%. These are attributed to training on video transcriptions and subtitle credits. BoH is built from phrases with n-gram log-probability below −10 that occur more than 4 times. Removal is delooping plus Aho-Corasick matching, with optional wav2vec2 forced alignment to confirm detections — [arXiv 2501.11378](https://arxiv.org/html/2501.11378v1)
- Careless Whisper (FAccT 2024): about 1.4% of segments contained hallucinated content, and some was harmful — [Careless Whisper extended abstract](https://koenecke.infosci.cornell.edu/files/CarelessWhisper_ExtendedAbstract.pdf); [Cornell news](https://news.cornell.edu/index%2Ephp/node/328846)
- Whisper's hallucinations are linked to YouTube training data, "where endings often feature music or silence". Higher hallucination rates appear with long pauses or weak vocal activity — [Hallucination Space Projection, arXiv 2609.04561](https://arxiv.org/pdf/2609.04561) (via search snippet)
- The OpenAI community reports Arabic "نعم" being transcribed as Latin "Naah"/"Naahe" by large-v3-turbo, a script-switch error — [OpenAI community thread](https://community.openai.com/t/issue-with-arabic-transcription-in-whisper-large-v3-turbo-naah-naahe/1291617)

### Inferences
- Suggested Arabic BoH seed list to match after normalization: ترجمة نانسي قنقر, اشتركوا في القناة / اشترك في القناة, لا تنسوا الاشتراك, شكرا على المشاهدة, شكرا لكم على المشاهدة, ترجمة/تدقيق/سبتايتل + name, موسيقى, plus English "Thank you", "Thanks for watching" and French "Sous-titrage ST' 501" / "Merci d'avoir regardé". Build a project-specific BoH by running the chosen model on non-speech chunks of the user's own videos (intros, music beds) and collecting frequent outputs, following the 2501.11378 method.
- Heuristic filters, all essentially zero CPU cost: (a) n-gram repetition or compression ratio above about 2.4 (Whisper's own `compression_ratio_threshold` default); (b) a segment with high `no_speech_prob` and low `avg_logprob`; (c) characters per second implausibly high or low for the segment duration; (d) a segment overlapping no VAD speech region; (e) Latin-script output when `language="ar"` and no French was expected (flag, do not delete).
- openai-whisper's `hallucination_silence_threshold` (used with word timestamps) was the strongest decoding-side setting in 2501.11378 (WER from 104.8 to 39.8 at 20 s), but it is far weaker than VAD.

### Gaps
- No peer-reviewed catalogue of Arabic-specific Whisper hallucination phrases was found. The Nancy Qunqar example comes from blogs, not a study.
- Hallucination behavior of Darija fine-tunes and of Qwen3-ASR-based models (MoulSot) was not documented.

## 9. YouTube auto-generated captions (yt-dlp --write-auto-subs) as an alternative or fallback

### Takeaway
No direct WER evaluation of YouTube auto-captions on Darija was found. The closest evidence (Tunisian) calls them "generally acceptable" but notes word truncation, substitutions and timing misalignments that required forced alignment. They make a useful free fallback, or a first-pass prompt for context-aware re-decoding, but cannot be the primary source, and their availability for Arabic varies by video.

### Cited Findings
- LinTO Tunisian dataset: over 85% of their YouTube data was transcribed with YouTube Auto-Transcribe. Results were "generally acceptable", with word truncation and incorrect substitutions, and forced alignment was needed to fix caption misalignment. No WER is given — [LinTO Tunisian datasets, arXiv 2504.02604](https://arxiv.org/pdf/2504.02604) (via search snippet)
- MGB-3 (Egyptian Arabic YouTube) reported relatively high baseline WER and used multi-reference WER to handle dialect spelling variation — [MGB-3, arXiv 1709.07276](https://ar5iv.labs.arxiv.org/html/1709.07276) (via search snippet)
- Another auto-subtitle tool (Veed.io, not YouTube) scored 38.857% WER on Jordanian Arabic, with deletions as the dominant error — [Najah repository study](https://repository.najah.edu/bitstreams/6827ee59-a24a-4f7b-a2d7-cb8efdb39481/download) (via search snippet)

### Inferences
- Use yt-dlp `--write-auto-subs --sub-langs ar --sub-format json3` (json3 or srv3 carries word-level timing where YouTube provides it) as (a) a fallback when local ASR fails, (b) a cheap first-pass to locate interesting moments, and (c) a decoder prompt for context-aware re-decoding (arXiv 2511.18774 style). Expect MSA-leaning spellings and Arabic-script French.

### Gaps
- No Darija-specific quality data for YouTube auto-captions. Whether YouTube offers Arabic auto-captions for a given Darija video, and how often, is undocumented. A small in-house test (10-20 clips, CER vs manual) is needed.
