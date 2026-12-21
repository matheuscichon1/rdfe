#!/usr/bin/env bash
# Agenda o agente do NotebookLM para rodar uma vez por dia no crontab do seu
# usuário (não precisa de sudo). Rode uma vez, na pasta do repositório:
#   bash notebooklm/agendar.sh "Soluções"
# Para tirar o agendamento:  bash notebooklm/agendar.sh --remover
set -euo pipefail
MARCA='# rdfe-notebooklm'
if [ "${1:-}" = "--remover" ]; then
  (crontab -l 2>/dev/null | grep -v "$MARCA") | crontab -
  echo "Agendamento removido."; exit 0
fi
NOTEBOOK="${1:?Informe o nome do notebook, ex.: bash notebooklm/agendar.sh \"Soluções\"}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
LOG="$HOME/.cache/rdfe-notebooklm.log"
mkdir -p "$(dirname "$LOG")"
PY="$(command -v python3)"
# Uma rodada por dia (12h07) cabe no limite do plano gratuito do NotebookLM,
# cerca de 50 consultas por dia. flock impede duas rodadas ao mesmo tempo.
LINHA="7 12 * * * PATH=\$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin cd '$REPO' && flock -n /tmp/rdfe-notebooklm.lock $PY notebooklm/agente.py --notebook '$NOTEBOOK' --total 50 --max-consultas 50 --publicar >> '$LOG' 2>&1 $MARCA"
(crontab -l 2>/dev/null | grep -v "$MARCA"; echo "$LINHA") | crontab -
echo "Agendado: todo dia às 12h07. Log em $LOG"
