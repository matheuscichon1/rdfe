#!/usr/bin/env bash
# Agenda o agente do NotebookLM para rodar duas vezes por dia, de segunda a sexta, no crontab do seu
# usuário (não precisa de sudo). Rode uma vez, na pasta do repositório:
#   bash notebooklm/agendar.sh "Soluções"
# Para tirar o agendamento:  bash notebooklm/agendar.sh --remover
set -euo pipefail
MARCA='# rdfe-notebooklm'
# O grep sai com erro quando não sobra linha (crontab vazio); isso não pode parar o script.
outras_tarefas() { crontab -l 2>/dev/null | grep -v "$MARCA" || true; }
if [ "${1:-}" = "--remover" ]; then
  (outras_tarefas) | crontab -
  echo "Agendamento removido."; exit 0
fi
NOTEBOOK="${1:?Informe o nome do notebook, ex.: bash notebooklm/agendar.sh \"Soluções\"}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
LOG="$HOME/.cache/rdfe-notebooklm.log"
mkdir -p "$(dirname "$LOG")"
PY="$(command -v python3)"
# Duas rodadas de 100 consultas (10h07 e 15h20, segunda a sexta), para o plano
# Google AI Plus. No plano gratuito, use uma rodada de 50.
# flock impede duas rodadas ao mesmo tempo.
COMANDO="PATH=\$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin cd '$REPO' && flock -n /tmp/rdfe-notebooklm.lock $PY notebooklm/agente.py --notebook '$NOTEBOOK' --total 100 --rejeicoes 90 --max-consultas 100 --publicar >> '$LOG' 2>&1 $MARCA"
(outras_tarefas; echo "7 10 * * 1-5 $COMANDO"; echo "20 15 * * 1-5 $COMANDO") | crontab -
echo "Agendado: segunda a sexta, às 10h07 e às 15h20. Log em $LOG"
