"""Prépare le modèle Whisper darija pour faster-whisper (CTranslate2, int8).

Fusionne l'adaptateur LoRA darija (Darija + français/anglais en alphabet latin)
dans whisper-large-v3-turbo, puis convertit le résultat au format CTranslate2.

À lancer UNE fois, dans l'environnement de conversion (torch + transformers + peft),
pas dans le venv du projet :

    python -m venv .venv-convert
    .venv-convert\\Scripts\\python -m pip install torch --index-url https://download.pytorch.org/whl/cpu
    .venv-convert\\Scripts\\python -m pip install transformers peft accelerate ctranslate2==<version du projet>
    .venv-convert\\Scripts\\python backend\\tools\\convert_darija_whisper.py

Le modèle est écrit dans backend/models/whisper-darija-turbo-ct2 (≈ 0,8 Go en int8),
dossier lu par défaut par la transcription « darija » (réglage WHISPER_DARIJA_MODEL).
"""
import argparse
import shutil
from pathlib import Path

BASE_MODEL = 'openai/whisper-large-v3-turbo'
ADAPTER = 'afyfbadreddine77/whisper-large-v3-turbo-darija'
DEFAULT_OUTPUT = Path(__file__).resolve().parents[1] / 'models' / 'whisper-darija-turbo-ct2'


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--base', default=BASE_MODEL)
    parser.add_argument('--adapter', default=ADAPTER)
    parser.add_argument('--output', type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument('--quantization', default='int8', help='int8 (CPU), int8_float16, float16…')
    parser.add_argument('--keep-merged', action='store_true', help='garder le modèle fusionné au format Transformers')
    args = parser.parse_args()

    import torch
    from ctranslate2.converters import TransformersConverter
    from peft import PeftModel
    from transformers import WhisperForConditionalGeneration, WhisperProcessor

    merged_dir = args.output.parent / f'{args.output.name}-merged-hf'
    print(f'[1/3] Chargement de {args.base} + adaptateur {args.adapter}…')
    base = WhisperForConditionalGeneration.from_pretrained(args.base, torch_dtype=torch.float32)
    generation_config = base.generation_config  # alignment_heads : horodatage au mot
    model = PeftModel.from_pretrained(base, args.adapter).merge_and_unload()
    model.generation_config = generation_config

    print(f'[2/3] Sauvegarde du modèle fusionné dans {merged_dir}…')
    merged_dir.mkdir(parents=True, exist_ok=True)
    model.save_pretrained(merged_dir, safe_serialization=True)
    try:
        processor = WhisperProcessor.from_pretrained(args.adapter)
    except Exception:  # dépôt d'adaptateur sans processeur complet
        processor = WhisperProcessor.from_pretrained(args.base)
    processor.save_pretrained(merged_dir)

    print(f'[3/3] Conversion CTranslate2 ({args.quantization}) vers {args.output}…')
    copy_files = [f for f in ('tokenizer.json', 'preprocessor_config.json') if (merged_dir / f).exists()]
    TransformersConverter(str(merged_dir), copy_files=copy_files).convert(
        str(args.output), quantization=args.quantization, force=True
    )
    # faster-whisper lit le nombre de bandes mel (128 pour large-v3/turbo) dans
    # preprocessor_config.json ; transformers récent ne l'écrit plus toujours.
    if not (args.output / 'preprocessor_config.json').exists():
        from huggingface_hub import hf_hub_download
        shutil.copy(hf_hub_download(args.base, 'preprocessor_config.json'), args.output / 'preprocessor_config.json')
    if not args.keep_merged:
        shutil.rmtree(merged_dir, ignore_errors=True)
    print(f'OK : {args.output}')


if __name__ == '__main__':
    main()
