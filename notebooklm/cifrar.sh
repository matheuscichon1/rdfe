#!/usr/bin/env bash
# Cifra a credencial do NotebookLM e grava no GitHub como 2 secrets separados
# do ambiente "notebooklm": o texto cifrado e a chave. Rode no SEU computador,
# depois de `notebooklm login --master-token --account SEU_EMAIL`:
#   bash notebooklm/cifrar.sh
# Nada é mostrado na tela nem fica salvo em disco depois.
set -euo pipefail
umask 077
ORIGEM="${NOTEBOOKLM_HOME:-$HOME/.notebooklm}/profiles/${NOTEBOOKLM_PROFILE:-default}/master_token.json"
[ -f "$ORIGEM" ] || { echo "Não achei $ORIGEM. Rode antes: notebooklm login --master-token --account SEU_EMAIL"; exit 1; }
command -v gh >/dev/null || { echo "Precisa do gh (GitHub CLI) logado: https://cli.github.com"; exit 1; }
python3 -c 'import json,sys; json.load(open(sys.argv[1]))' "$ORIGEM" || { echo "master_token.json inválido."; exit 1; }
TMP="$(mktemp -d)"; trap 'find "$TMP" -type f -exec shred -u {} + 2>/dev/null; rm -rf "$TMP"' EXIT
# Chave aleatória de 256 bits; AES-256-CBC com PBKDF2 (600 mil iterações) e sal.
openssl rand -base64 48 | tr -d '\n' > "$TMP/chave"
openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -md sha256 -in "$ORIGEM" -pass file:"$TMP/chave" | base64 -w0 > "$TMP/cifrado"
# Confere que decifra antes de gravar.
base64 -d "$TMP/cifrado" | openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -pass file:"$TMP/chave" | cmp -s - "$ORIGEM" \
  || { echo "Falha ao conferir a cifra."; exit 1; }
REPO="$(cd "$(dirname "$0")/.." && gh repo view --json nameWithOwner -q .nameWithOwner)"
gh secret set NOTEBOOKLM_CRED_CIFRADA --env notebooklm --repo "$REPO" < "$TMP/cifrado"
gh secret set NOTEBOOKLM_CRED_CHAVE --env notebooklm --repo "$REPO" < "$TMP/chave"
echo "Secrets gravados no ambiente \"notebooklm\" de $REPO."
echo "Para trocar a credencial no futuro, rode este script de novo."
