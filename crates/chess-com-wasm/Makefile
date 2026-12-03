.PHONY: wasm build-wasm

TARGET_DIR := $(abspath $(CURDIR)/../../target)
PKG_DIR := pkg
WASM := $(TARGET_DIR)/wasm32-unknown-unknown/release/chess_com_wasm.wasm

wasm:
	cargo build --target wasm32-unknown-unknown

build-wasm:
	cargo build --release --target wasm32-unknown-unknown -p chess-com-wasm
	cargo install wasm-bindgen-cli --version 0.2.130 --locked
	wasm-bindgen --target web --out-dir $(PKG_DIR) $(WASM)
