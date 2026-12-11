# Local Qwen Code + Ollama Configuration

This records the developer-machine setup used by Qwen Code to call the local Ollama server. It is separate from the smart-diagram application's proposed runtime defaults in `PRD.md`; it does not change those defaults.

## Active model

- Base model: `qwen4:35b-a3b-q4_K_M`
- Ollama alias: `qwen4-35b-256k:latest`
- Per-model context: `262144` tokens
- Qwen Code provider ID and active model name: `qwen4-35b-256k`
- Ollama API endpoint: the existing private Ollama host on port `11434`, using the OpenAI-compatible `/v1` endpoint. The private hostname is intentionally not recorded here.

The alias was created with this Modelfile:

```text
FROM qwen4:35b-a3b-q4_K_M
PARAMETER num_ctx 262144
```

Create or inspect the alias with:

```powershell
ollama create qwen4-35b-256k -f .\Modelfile
ollama show qwen4-35b-256k --modelfile
```

The original model remains available unchanged. The server-wide `OLLAMA_CONTEXT_LENGTH` default may remain at `131072`; the alias sets its own context through `PARAMETER num_ctx`.

## Qwen Code settings

User settings file: `%USERPROFILE%\.qwen\settings.json`.

The active `modelProviders.openai` entry uses:

- `id`: `qwen4-35b-256k`
- `baseUrl`: the existing private Ollama URL ending in `:11434/v1`
- `envKey`: `OLLAMA_API_KEY` (a non-empty placeholder is sufficient for local Ollama)
- `generationConfig.contextWindowSize`: `262144`
- `generationConfig.timeout`: `600000` ms
- `generationConfig.streamIdleTimeoutMs`: `600000` ms

`model.name` is `qwen4-35b-256k`, and `model.baseUrl` matches that provider's `baseUrl`. Keep these client values aligned with the Ollama alias. Do not copy private endpoint names or real credentials into this document or a project commit.

## Verification

- `ollama show` confirmed the alias contains `PARAMETER num_ctx 262144`.
- A short inference followed by `ollama ps` showed context `262144` and `100% GPU`.
- Qwen Code `0.29.9` completed a synthetic long-input retrieval test and returned the unique marker placed at the beginning of a 7,500-record document (765,050 bytes). The final exact token count was not captured.
- An initial larger probe was rejected by Qwen Code's safe-send limit before it reached Ollama; the reduced probe completed.
