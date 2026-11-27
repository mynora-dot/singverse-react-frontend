SHELL := /bin/sh
.DEFAULT_GOAL := help
.PHONY: frontend-setup frontend-dev frontend-check frontend-build release help

node_modules/.package-lock.json: package.json package-lock.json
	npm ci

frontend-setup: node_modules/.package-lock.json
frontend-dev: frontend-setup
	npm run dev

frontend-check frontend-build: frontend-setup
	npm run build

release: frontend-setup
	version="$$(python3 scripts/build_version.py --required)" && \
		SINGVERSE_VERSION="$$version" npm run build && \
		SINGVERSE_VERSION="$$version" python3 scripts/package-release.py

help:
	@printf '%s\n' 'frontend-setup frontend-dev frontend-check frontend-build release'
