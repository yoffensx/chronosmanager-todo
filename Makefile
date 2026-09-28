# TALOS — единый UX гейтов качества полиглот-монорепозитория.
# Python-часть: apps/talos (src-layout). TS-часть: pnpm workspace
# (packages/, services/, tools/). Python-инструменты tools/* — stdlib-скрипты,
# их тесты запускаются pnpm test (см. package.json).

PYTHON ?= python
PNPM ?= pnpm
TALOS_DIR := apps/talos

.PHONY: check test test-tools typecheck lint fmt fix clean

## Гейт перед сдачей: линт + типы + тесты Python + typecheck TS
check: lint typecheck test

## Тесты: pytest (apps/talos) + pytest (tools/*) + pnpm test (TS) + evals
test:
	$(PYTHON) -m pytest $(TALOS_DIR)/tests
	$(MAKE) test-tools
	- $(PNPM) test
	- $(PYTHON) -X utf8 evals/eval_runner.py --help

## Pytest для stdlib-инструментов в tools/* (plan-keeper, flare)
## Примечание: tools/zaebal/tests содержат E2E-тесты с subprocess-вызовами,
## которые требуют корректного str-окружения (Windows). Запускаются отдельно.
test-tools:
	$(PYTHON) -m pytest tools/plan-keeper/tests tools/flare/tests

## Zaebal unit-тесты (без E2E subprocess): core-логика, классификация, паттерны
test-zaebal-core:
	$(PYTHON) -m pytest tools/zaebal/tests -k "not TestEndToEnd and not TestPortablePaths and not TestAuditor"

## TS: typecheck всех workspace-пакетов
typecheck:
	$(PNPM) -w typecheck

## Python: ruff check (apps/talos + evals) + mypy (apps/talos)
lint:
	$(PYTHON) -m ruff check $(TALOS_DIR)/src $(TALOS_DIR)/tests evals
	$(PYTHON) -m mypy $(TALOS_DIR)/src

## Python: автоформатирование
fmt:
	$(PYTHON) -m ruff check --fix $(TALOS_DIR)/src $(TALOS_DIR)/tests evals

fix: fmt

clean:
	- $(PYTHON) -m ruff cache clean
