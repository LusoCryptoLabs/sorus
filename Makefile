# Builds and checks. Needs Rust (rust-toolchain.toml) and riscv64-unknown-elf-gcc.
# bin/ holds the reference binaries: the bytes that checksums.txt names. A build gives those bytes
# only in the container of Dockerfile.repro, because the C compiler's version and the cargo
# home's path end up in the binary.
T := riscv64imac-unknown-none-elf/release
C := $(CURDIR)/contracts
REF := $(CURDIR)/bin
TESTS := cd contracts/tests && cargo test --release --locked
UPG := SHARD_UPGRADABLE=1 SHARD_TYPE=$(C)/type/target-upg/$(T)/badge-shard SHARD_GUARD=$(C)/guard/target-upg/$(T)/badge-guard

build:
	cd contracts/type && cargo build --release --locked
	cd contracts/guard && cargo build --release --locked

# The testnet form: scripts named by type id. Kept apart in target-upg.
build-upgradable:
	cd contracts/type && cargo build --release --locked --features upgradable --target-dir target-upg
	cd contracts/guard && cargo build --release --locked --features upgradable --target-dir target-upg

# This tree's build: both scripts on every transaction, then each alone with a stand-in for the
# other, then the guard's own tests, and the tree of the vectors in Python. The vectors always run on bin/final.
test: build
	$(TESTS)
	cd contracts/tests && SHARD_GUARD=none cargo test --release --locked --test shard --test promises --test model
	cd contracts/tests && SHARD_TYPE=none cargo test --release --locked --test shard --test promises --test model
	cd contracts/guard-tests && cargo test --release --locked
	python3 scripts/tree_check.py

test-upgradable: build-upgradable
	cd contracts/tests && $(UPG) cargo test --release --locked --test shard --test promises --test model

# The same suites on the bytes in bin/, both forms.
test-reference:
	sha256sum -c checksums.txt
	cd contracts/tests && SHARD_TYPE=$(REF)/final/badge-shard SHARD_GUARD=$(REF)/final/badge-guard cargo test --release --locked
	cd contracts/tests && SHARD_UPGRADABLE=1 SHARD_TYPE=$(REF)/upgradable/badge-shard SHARD_GUARD=$(REF)/upgradable/badge-guard \
	  cargo test --release --locked --test shard --test promises --test model

# This tree's builds are byte for byte the reference binaries. True in the container only.
same: build build-upgradable
	cmp contracts/type/target/$(T)/badge-shard bin/final/badge-shard
	cmp contracts/guard/target/$(T)/badge-guard bin/final/badge-guard
	cmp contracts/type/target-upg/$(T)/badge-shard bin/upgradable/badge-shard
	cmp contracts/guard/target-upg/$(T)/badge-guard bin/upgradable/badge-guard
	@echo the four builds match bin/

.PHONY: build build-upgradable test test-upgradable test-reference same
