#!/usr/bin/env python3
"""
Minimal smoke test for running PaddleOCR-VL against SiliconFlow on a local PDF.

This script does not touch product code. It wraps the official `paddleocr`
CLI so we can verify whether SiliconFlow's hosted PaddleOCR-VL endpoint can
produce Markdown/assets close to the official demo experience.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable, List, Optional


DEFAULT_BASE_URL = "https://api.siliconflow.cn/v1"
DEFAULT_MODELS = [
    "PaddlePaddle/PaddleOCR-VL-1.5",
    "PaddlePaddle/PaddleOCR-VL",
]
PADDLEX_VL_TEMPLATE_RELATIVE_GLOB = "lib/python*/site-packages/paddlex/configs/pipelines/PaddleOCR-VL.yaml"
PADDLEX_VL_TEMPLATE_SNIPPET = """  VLRecognition:
    module_name: vl_recognition
    model_name: PaddleOCR-VL-0.9B
    model_dir: null
    batch_size: 4096
    genai_config:
      backend: native
"""


@dataclass
class AttemptResult:
    model: str
    run_dir: str
    return_code: int
    markdown_files: List[str]
    image_files: List[str]
    stdout_log: str
    stderr_log: str
    paddlex_config: str
    success: bool
    error: Optional[str] = None


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Smoke test SiliconFlow PaddleOCR-VL PDF -> Markdown export.")
    parser.add_argument("--input", required=True, help="Absolute path to the PDF file to parse.")
    parser.add_argument(
        "--output-dir",
        default=".tmp/paddleocr-vl-smoke",
        help="Directory used to store test outputs.",
    )
    parser.add_argument(
        "--base-url",
        default=os.environ.get("SILICONFLOW_BASE_URL", DEFAULT_BASE_URL),
        help="SiliconFlow API base URL.",
    )
    parser.add_argument(
        "--api-key",
        default=os.environ.get("SILICONFLOW_API_KEY"),
        help="SiliconFlow API key. Defaults to SILICONFLOW_API_KEY.",
    )
    parser.add_argument(
        "--model",
        action="append",
        dest="models",
        help="Model to try. Can be provided multiple times. Defaults to two known PaddleOCR-VL model ids.",
    )
    parser.add_argument(
        "--paddleocr-bin",
        default=os.environ.get("PADDLEOCR_BIN", "paddleocr"),
        help="Path to the paddleocr executable.",
    )
    parser.add_argument(
        "--stop-after-first-success",
        action="store_true",
        help="Stop once one model/pipeline combination succeeds.",
    )
    return parser.parse_args()


def resolve_models(models: Optional[Iterable[str]]) -> List[str]:
    resolved = list(models or DEFAULT_MODELS)
    seen = set()
    deduped = []
    for model in resolved:
        if model not in seen:
            seen.add(model)
            deduped.append(model)
    return deduped


def find_markdown_files(path: Path) -> List[str]:
    return sorted(str(item.relative_to(path)) for item in path.rglob("*.md"))


def find_image_files(path: Path) -> List[str]:
    image_exts = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
    return sorted(str(item.relative_to(path)) for item in path.rglob("*") if item.suffix.lower() in image_exts)


def redact_secret(text: str, secret: str) -> str:
    if not secret:
        return text
    return text.replace(secret, "***REDACTED_API_KEY***")


def resolve_paddlex_template(paddleocr_bin: str) -> Path:
    bin_path = Path(paddleocr_bin).expanduser().resolve()
    venv_root = bin_path.parent.parent
    matches = sorted(venv_root.glob(PADDLEX_VL_TEMPLATE_RELATIVE_GLOB))
    if not matches:
        raise FileNotFoundError(
            f"Cannot find PaddleOCR-VL template config under {venv_root}."
        )
    return matches[0]


def write_paddlex_config(template_path: Path, destination: Path, model: str, base_url: str, api_key: str) -> None:
    template = template_path.read_text(encoding="utf-8")
    replacement = f"""  VLRecognition:
    module_name: vl_recognition
    model_name: PaddleOCR-VL-0.9B
    model_dir: null
    batch_size: 4096
    genai_config:
      backend: vllm-server
      server_url: {base_url}
      client_kwargs:
        model_name: {model}
        api_key: {api_key}
"""
    if PADDLEX_VL_TEMPLATE_SNIPPET not in template:
        raise RuntimeError("Unexpected PaddleOCR-VL template format. Cannot inject SiliconFlow settings.")
    destination.write_text(
        template.replace(PADDLEX_VL_TEMPLATE_SNIPPET, replacement, 1),
        encoding="utf-8",
    )


def summarize_markdown(output_dir: Path) -> dict:
    markdown_files = list(output_dir.rglob("*.md"))
    if not markdown_files:
        return {
            "markdown_found": False,
            "markdown_preview": "",
            "image_refs": 0,
            "table_markers": 0,
            "formula_markers": 0,
        }

    largest = max(markdown_files, key=lambda p: p.stat().st_size)
    text = largest.read_text(encoding="utf-8", errors="replace")
    preview = "\n".join(text.splitlines()[:60])

    return {
        "markdown_found": True,
        "largest_markdown": str(largest.relative_to(output_dir)),
        "largest_markdown_size": largest.stat().st_size,
        "markdown_preview": preview,
        "image_refs": text.count("!["),
        "table_markers": text.count("|"),
        "formula_markers": text.count("$$") + text.count("\\(") + text.count("\\["),
    }


def run_attempt(
    paddleocr_bin: str,
    pdf_path: Path,
    output_root: Path,
    base_url: str,
    api_key: str,
    model: str,
    template_path: Path,
) -> AttemptResult:
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    run_dir = output_root / f"{timestamp}_{model.replace('/', '__').replace('.', '_')}"
    run_dir.mkdir(parents=True, exist_ok=True)

    stdout_log = run_dir / "stdout.log"
    stderr_log = run_dir / "stderr.log"
    paddlex_config = run_dir / "PaddleOCR-VL.siliconflow.yaml"
    write_paddlex_config(template_path, paddlex_config, model, base_url, api_key)

    cmd = [
        paddleocr_bin,
        "doc_parser",
        "--input",
        str(pdf_path),
        "--save_path",
        str(run_dir),
        "--format_block_content",
        "true",
        "--paddlex_config",
        str(paddlex_config),
    ]

    env = os.environ.copy()
    env["DISABLE_MODEL_SOURCE_CHECK"] = "True"

    process = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env)
    stdout_text = redact_secret(process.stdout, api_key)
    stderr_text = redact_secret(process.stderr, api_key)
    stdout_log.write_text(stdout_text, encoding="utf-8", errors="replace")
    stderr_log.write_text(stderr_text, encoding="utf-8", errors="replace")

    markdown_files = find_markdown_files(run_dir)
    image_files = find_image_files(run_dir)
    success = process.returncode == 0 and bool(markdown_files)

    error = None
    if process.returncode != 0:
        error = f"paddleocr exited with code {process.returncode}"
    elif not markdown_files:
        error = "Command finished without generating any markdown file."

    summary = summarize_markdown(run_dir)
    (run_dir / "summary.json").write_text(
        json.dumps(
            {
                "attempt": {
                    "model": model,
                    "return_code": process.returncode,
                    "command": cmd,
                },
                "artifacts": {
                    "markdown_files": markdown_files,
                    "image_files": image_files,
                },
                "content_summary": summary,
                "stdout_tail": stdout_text[-4000:],
                "stderr_tail": stderr_text[-4000:],
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )

    return AttemptResult(
        model=model,
        run_dir=str(run_dir),
        return_code=process.returncode,
        markdown_files=markdown_files,
        image_files=image_files,
        stdout_log=str(stdout_log),
        stderr_log=str(stderr_log),
        paddlex_config=str(paddlex_config),
        success=success,
        error=error,
    )


def main() -> int:
    args = parse_args()
    pdf_path = Path(args.input).expanduser().resolve()
    output_root = Path(args.output_dir).expanduser().resolve()

    if not pdf_path.exists():
        print(f"Input file does not exist: {pdf_path}", file=sys.stderr)
        return 2

    if not args.api_key:
        print("Missing API key. Pass --api-key or set SILICONFLOW_API_KEY.", file=sys.stderr)
        return 2

    paddleocr_path = shutil.which(args.paddleocr_bin) if os.sep not in args.paddleocr_bin else args.paddleocr_bin
    if not paddleocr_path:
        print(
            "Cannot find `paddleocr` executable. Install it first, for example with "
            '`python3 -m pip install "paddleocr[doc-parser]"`.',
            file=sys.stderr,
        )
        return 2

    output_root.mkdir(parents=True, exist_ok=True)
    models = resolve_models(args.models)
    template_path = resolve_paddlex_template(paddleocr_path)

    attempts: List[AttemptResult] = []
    for model in models:
        result = run_attempt(
            paddleocr_bin=paddleocr_path,
            pdf_path=pdf_path,
            output_root=output_root,
            base_url=args.base_url,
            api_key=args.api_key,
            model=model,
            template_path=template_path,
        )
        attempts.append(result)

        print(json.dumps(asdict(result), ensure_ascii=False, indent=2))
        if result.success and args.stop_after_first_success:
            break

    report_path = output_root / "report.json"
    report_path.write_text(
        json.dumps(
            {
                "input": str(pdf_path),
                "base_url": args.base_url,
                "attempts": [asdict(item) for item in attempts],
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )

    if any(item.success for item in attempts):
        print(f"Smoke test finished. Report: {report_path}")
        return 0

    print(f"Smoke test failed for all attempts. Report: {report_path}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
