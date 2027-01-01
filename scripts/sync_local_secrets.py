"""
可选本地私密配置同步工具（绝不将任何 API Key 写入代码仓库）。
普通用户推荐直接右键爱弥斯 -> 设置面板 -> 「语音与系统」->「自定义 AI / 语音接口」填写配置；
若本机已部署 AstrBot 与 GPT-SoVITS，可通过环境变量指定数据目录一键同步至：
    %USERPROFILE%/.aemeath-desktop/local_secrets.json

用法示例（PowerShell）：
    $env:ASTRBOT_DATA_DIR = "<path-to-AstrBot>/data"
    $env:SOVITS_DEFAULT_REF_WAV = "<path-to-refs>/default.wav"
    python scripts/sync_local_secrets.py
"""

from __future__ import annotations

import json
import os
from pathlib import Path

ASTRBOT_DATA_DIR = Path(os.environ.get("ASTRBOT_DATA_DIR", "").strip()) if os.environ.get("ASTRBOT_DATA_DIR", "").strip() else None
ASTRBOT_CMD_CFG = (ASTRBOT_DATA_DIR / "cmd_config.json") if ASTRBOT_DATA_DIR else None
SOVITS_PLUGIN_CFG = (
    ASTRBOT_DATA_DIR / "config" / "astrbot_plugin_GPT_SoVITS_config.json"
    if ASTRBOT_DATA_DIR
    else None
)
DEFAULT_REF_WAV = os.environ.get("SOVITS_DEFAULT_REF_WAV", "").strip()
TARGET_DIR = Path(os.environ.get("USERPROFILE") or Path.home()) / ".aemeath-desktop"
TARGET_FILE = TARGET_DIR / "local_secrets.json"

ALLOWED_EMOTIONS = ("默认", "温柔", "开心", "愤怒", "悲伤", "搞怪", "无语")


def load_deepseek_config() -> dict:
    cfg = {
        "enabled": False,
        "apiBase": "https://api.deepseek.com/v1",
        "apiKey": "",
        "model": "deepseek-flash",
        "disableThinking": True,
        "temperature": 1.0,
        "maxTokens": 64,
        "timeoutMs": 4500,
    }
    if not ASTRBOT_CMD_CFG or not ASTRBOT_CMD_CFG.exists():
        return cfg

    raw = json.loads(ASTRBOT_CMD_CFG.read_text(encoding="utf-8-sig"))
    sources = {
        s.get("id"): s
        for s in raw.get("provider_sources", [])
        if isinstance(s, dict) and s.get("id")
    }
    ds_src = sources.get("deepseek")
    if ds_src:
        api_base = str(ds_src.get("api_base") or cfg["apiBase"]).strip().rstrip("/")
        keys = ds_src.get("key") or []
        if isinstance(keys, str):
            key = keys.strip()
        elif isinstance(keys, list):
            key = next((str(k).strip() for k in keys if str(k).strip()), "")
        else:
            key = ""
        cfg["apiBase"] = api_base
        cfg["apiKey"] = key
        cfg["enabled"] = bool(key)

    for pr in raw.get("provider", []):
        if not isinstance(pr, dict):
            continue
        if pr.get("provider_source_id") == "deepseek" and pr.get("enable"):
            model = str(pr.get("model") or "").strip()
            if model:
                cfg["model"] = model
            extra = pr.get("custom_extra_body") or {}
            if isinstance(extra, dict):
                thinking = extra.get("thinking")
                if isinstance(thinking, dict) and thinking.get("type") == "disabled":
                    cfg["disableThinking"] = True
                if isinstance(extra.get("temperature"), (int, float)):
                    cfg["temperature"] = float(extra["temperature"])
            break

    return cfg


def load_sovits_config() -> dict:
    emotions: dict[str, dict] = {}
    if DEFAULT_REF_WAV:
        emotions["默认"] = {
            "refAudioPath": DEFAULT_REF_WAV,
            "promptText": os.environ.get("SOVITS_DEFAULT_PROMPT", "").strip(),
            "speedFactor": 1.04,
            "fragmentInterval": 0.2,
        }
    base_url = os.environ.get("SOVITS_BASE_URL", "http://127.0.0.1:9880").strip().rstrip("/")

    if SOVITS_PLUGIN_CFG and SOVITS_PLUGIN_CFG.exists():
        raw = json.loads(SOVITS_PLUGIN_CFG.read_text(encoding="utf-8-sig"))
        base_url = str((raw.get("client") or {}).get("base_url") or base_url).strip().rstrip("/")
        dp = raw.get("default_params") or {}
        if dp.get("ref_audio_path") and dp.get("prompt_text"):
            emotions["默认"] = {
                "refAudioPath": str(dp["ref_audio_path"]),
                "promptText": str(dp["prompt_text"]),
                "speedFactor": float(dp.get("speed_factor", 1.04)),
                "fragmentInterval": float(dp.get("fragment_interval", 0.2)),
            }
        for entry in raw.get("entry_storage") or []:
            if not isinstance(entry, dict):
                continue
            name = str(entry.get("name") or "").strip()
            # 绝对红线：严禁导入「疑问」情绪
            if name not in ALLOWED_EMOTIONS:
                continue
            ref_path = str(entry.get("ref_audio_path") or "").strip()
            prompt_text = str(entry.get("prompt_text") or "").strip()
            if ref_path and prompt_text:
                emotions[name] = {
                    "refAudioPath": ref_path,
                    "promptText": prompt_text,
                    "speedFactor": float(entry.get("speed_factor", 1.04)),
                    "fragmentInterval": float(entry.get("fragment_interval", 0.2)),
                }

    # 验证磁盘文件存在性
    missing = [
        (emo, v["refAudioPath"])
        for emo, v in emotions.items()
        if not Path(v["refAudioPath"]).exists()
    ]
    if missing:
        raise FileNotFoundError(f"Missing GPT-SoVITS ref audio files: {missing}")

    return {
        "enabled": bool(emotions),
        "baseUrl": base_url,
        "probeTimeoutMs": 150,
        "synthTimeoutMs": 8500,
        "emotions": emotions,
    }


def main() -> None:
    llm = load_deepseek_config()
    tts = load_sovits_config()

    payload = {
        "llm": llm,
        "tts": tts,
    }

    TARGET_DIR.mkdir(parents=True, exist_ok=True)
    TARGET_FILE.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    # 脱敏打印校验摘要（绝不泄露 apiKey）
    print(f"SYNCED_OK: {TARGET_FILE}")
    print(
        f"  LLM: enabled={llm['enabled']} apiBase={llm['apiBase']} model={llm['model']} "
        f"disableThinking={llm['disableThinking']} keyLen={len(llm['apiKey'])}"
    )
    print(
        f"  TTS: enabled={tts['enabled']} baseUrl={tts['baseUrl']} "
        f"emotions={list(tts['emotions'].keys())}"
    )


if __name__ == "__main__":
    main()
