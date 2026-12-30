import json
import sys
from pathlib import Path

import pytest

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))
sys.path.insert(0, str(RAIZ / "provas"))
sys.path.insert(0, str(RAIZ / "testes"))

from loja.caixa import Compra, Loja  # noqa: E402

HOJE = "2027-01-06"


@pytest.fixture
def cadastro():
    return json.loads((RAIZ / "dados" / "loja.json").read_text("utf-8"))


@pytest.fixture
def loja(cadastro):
    return Loja(cadastro)


@pytest.fixture
def compra(loja):
    return Compra(loja, HOJE)
