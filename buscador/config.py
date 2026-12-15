"""Configuração do buscador.

Todos os parâmetros têm um valor padrão aqui e podem ser trocados por variável
de ambiente (prefixo BUSCADOR_), sem editar código. Exemplos:

    BUSCADOR_SEEDS="https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp87.htm"
    BUSCADOR_CONCURRENCY=16
    BUSCADOR_ALLOWED_DOMAINS="planalto.gov.br"
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _env_str(name: str, default: str) -> str:
    return os.environ.get(f"BUSCADOR_{name}", default)


def _env_int(name: str, default: int) -> int:
    raw = os.environ.get(f"BUSCADOR_{name}")
    return int(raw) if raw not in (None, "") else default


def _env_float(name: str, default: float) -> float:
    raw = os.environ.get(f"BUSCADOR_{name}")
    return float(raw) if raw not in (None, "") else default


def _env_list(name: str, default: list[str]) -> list[str]:
    raw = os.environ.get(f"BUSCADOR_{name}")
    if raw is None:
        return list(default)
    return [item.strip() for item in raw.split(",") if item.strip()]


@dataclass(frozen=True)
class Settings:
    # --- Armazenamento -------------------------------------------------------
    db_path: Path = field(default_factory=lambda: Path(_env_str("DB_PATH", "data/buscador.db")))

    # --- Escopo do rastreamento ----------------------------------------------
    # URLs iniciais. São enfileiradas na primeira execução (e sempre que você
    # rodar `python crawler.py --seed URL`).
    # Padrão: fontes oficiais da legislação fiscal (o buscador alimenta a
    # "Busca na web" do Revisor automático do KMM Sys). Troque à vontade.
    seeds: list[str] = field(default_factory=lambda: _env_list("SEEDS", [
        "https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp87.htm",
        "https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm",
        "https://www.confaz.fazenda.gov.br/legislacao",
        "https://www.gov.br/receitafederal/pt-br/assuntos/orientacao-tributaria",
        "https://www.nfe.fazenda.gov.br/portal/principal.aspx",
        "https://dfe-portal.svrs.rs.gov.br/Nfe",
        "https://dfe-portal.svrs.rs.gov.br/Cte",
        "https://dfe-portal.svrs.rs.gov.br/Mdfe",
        "https://www.gov.br/nfse/pt-br",
    ]))
    # Se não estiver vazio, só segue links destes domínios (e subdomínios).
    # Vazio = segue para qualquer domínio (a web inteira, com cuidado).
    allowed_domains: list[str] = field(default_factory=lambda: _env_list("ALLOWED_DOMAINS", [
        "planalto.gov.br",
        "confaz.fazenda.gov.br",
        "www.gov.br",
        "nfe.fazenda.gov.br",
        "dfe-portal.svrs.rs.gov.br",
    ]))
    # Profundidade máxima a partir de uma seed (seed = 0).
    max_depth: int = field(default_factory=lambda: _env_int("MAX_DEPTH", 3))
    # Para de descobrir novas URLs quando a fronteira passar deste tamanho.
    max_frontier: int = field(default_factory=lambda: _env_int("MAX_FRONTIER", 200_000))
    # URLs que casam com qualquer destas expressões regulares nunca entram na
    # fila: busca interna, login, carrinho, calendários infinitos... São
    # páginas que multiplicam URLs sem trazer conteúdo novo.
    exclude_patterns: list[str] = field(default_factory=lambda: _env_list("EXCLUDE_PATTERNS", [
        r"[?&](q|query|search|searchabletext|s|busca)=",
        r"/(search|busca|pesquisa)(/|$|\?)",
        r"/(login|logout|signin|signup|entrar|sair|cadastro|carrinho|cart|checkout)(/|$|\?)",
        r"[?&](sort|order|orderby|replytocom)=",
        r"/(calendar|calendario)/\d{4}",
        # Documentos que o CAVOK não emite (só NF-e, CT-e, MDF-e e NFS-e): as
        # seções deles no portal da SVRS só tomariam tempo e espaço no índice.
        r"dfe-portal\.svrs\.rs\.gov\.br/(BPE|NFCOM|NF3E|NFGAS|NFAG|NFABI|NFCE|DCE|CFF|NFF)(/|$|\?)",
        # Catálogo genérico de serviços do gov.br (não é legislação fiscal).
        r"www\.gov\.br/pt-br/categorias/",
    ]))
    # Links seguidos por página (evita explosão em páginas-índice gigantes).
    max_links_per_page: int = field(default_factory=lambda: _env_int("MAX_LINKS_PER_PAGE", 200))

    # --- Concorrência e cortesia (politeness) -------------------------------
    # Requisições simultâneas no total (entre hosts diferentes).
    concurrency: int = field(default_factory=lambda: _env_int("CONCURRENCY", 8))
    # Intervalo mínimo entre duas requisições ao mesmo host, em segundos.
    # Se o robots.txt pedir um Crawl-delay maior, vale o do robots.txt.
    per_host_delay: float = field(default_factory=lambda: _env_float("PER_HOST_DELAY", 2.0))
    # Teto para o Crawl-delay do robots.txt (um host com delay absurdo não
    # trava o worker; as URLs dele só ficam mais espaçadas).
    max_crawl_delay: float = field(default_factory=lambda: _env_float("MAX_CRAWL_DELAY", 60.0))
    connect_timeout: float = field(default_factory=lambda: _env_float("CONNECT_TIMEOUT", 10.0))
    read_timeout: float = field(default_factory=lambda: _env_float("READ_TIMEOUT", 20.0))
    # Tamanho máximo de corpo baixado; o resto é descartado.
    max_body_bytes: int = field(default_factory=lambda: _env_int("MAX_BODY_BYTES", 3 * 1024 * 1024))
    max_redirects: int = field(default_factory=lambda: _env_int("MAX_REDIRECTS", 5))
    # User-Agent identificável. Troque a URL de contato pela sua.
    user_agent: str = field(default_factory=lambda: _env_str(
        "USER_AGENT", "BuscadorLocalBot/1.0 (+https://example.com/bot; crawler educacional)"
    ))
    # Token usado para casar regras do robots.txt (a parte antes da "/").
    robots_agent: str = field(default_factory=lambda: _env_str("ROBOTS_AGENT", "BuscadorLocalBot"))
    # Por quanto tempo o robots.txt de um host fica em cache.
    robots_ttl: float = field(default_factory=lambda: _env_float("ROBOTS_TTL", 24 * 3600))

    # --- Re-rastreamento e erros --------------------------------------------
    # Depois de quanto tempo uma página já visitada volta para a fila.
    recrawl_after: float = field(default_factory=lambda: _env_float("RECRAWL_AFTER", 7 * 24 * 3600))
    # Tentativas antes de desistir de uma URL com erro transitório.
    max_attempts: int = field(default_factory=lambda: _env_int("MAX_ATTEMPTS", 3))
    # Espera base (segundos) do recuo exponencial depois de um erro.
    retry_backoff: float = field(default_factory=lambda: _env_float("RETRY_BACKOFF", 300.0))
    # Uma URL "em andamento" há mais que isso é considerada abandonada
    # (o worker caiu no meio) e volta para a fila.
    stale_claim_after: float = field(default_factory=lambda: _env_float("STALE_CLAIM_AFTER", 15 * 60))

    # --- Indexação -----------------------------------------------------------
    # Textos menores que isso (após limpeza) não são indexados.
    min_text_chars: int = field(default_factory=lambda: _env_int("MIN_TEXT_CHARS", 200))
    # Limite de texto guardado por documento.
    max_text_chars: int = field(default_factory=lambda: _env_int("MAX_TEXT_CHARS", 200_000))
    # Pesos do BM25: título vale mais que o corpo.
    weight_title: float = field(default_factory=lambda: _env_float("WEIGHT_TITLE", 10.0))
    weight_body: float = field(default_factory=lambda: _env_float("WEIGHT_BODY", 1.0))

    # --- Execução ------------------------------------------------------------
    # 0 = roda para sempre. Útil para testes: para depois de N páginas.
    max_pages_per_run: int = field(default_factory=lambda: _env_int("MAX_PAGES_PER_RUN", 0))
    # Quanto o worker dorme quando a fila não tem nada pronto.
    idle_sleep: float = field(default_factory=lambda: _env_float("IDLE_SLEEP", 5.0))


def load_settings() -> Settings:
    return Settings()
