# TALOS — единый UX гейтов качества полиглот-монорепозитория.
# Python-часть: apps/talos (src-layout). TS-часть: pnpm workspace
# (packages/, services/, tools/). Python-инструменты tools/* — stdlib-скрипты,
# их тесты запускаются pnpm test (см. package.json).

PYTHON ?= python
PNPM ?= pnpm
TALOS_DIR := apps/talos

.PHONY: check test typecheck lint fmt fix clean

## Гейт перед сдачей: линт + типы + тесты Python + typecheck TS
check: lint typecheck test

## Тесты: pytest (apps/talos) + pnpm test (TS + stdlib-инструменты) + evals
test:
	$(PYTHON) -m pytest $(TALOS_DIR)/tests
	- $(PNPM) test
	- $(PYTHON) -X utf8 evals/eval_runner.py --help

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
