# Builds and checks. Needs Rust through rustup (rust-toolchain.toml, and the nightly below) and riscv64-unknown-elf-gcc.
# bin/ holds the reference binaries: the bytes that checksums.txt names. A build gives those bytes
# only in the container of Dockerfile.repro, because the C compiler's version and the cargo
# home's path end up in the binary.
T := riscv64imac-unknown-none-elf/release
C := $(CURDIR)/contracts
REF := $(CURDIR)/bin
TESTS := cd contracts/tests && cargo test --release --locked
UPG := SHARD_UPGRADABLE=1 SHARD_TYPE=$(C)/type/target-upg/$(T)/badge-shard SHARD_GUARD=$(C)/guard/target-upg/$(T)/badge-guard

# Both forms are built small, because every byte on chain locks 1 CKB: core built for size, a panic
# that stops the VM at once and carries no text, and contracts/small.ld. The source is the same.
NIGHTLY := nightly-2026-10-26
SMALL := RUSTFLAGS="-C target-feature=-a,+forced-atomics,+zba,+zbb -C link-arg=-T$(C)/small.ld -C link-arg=-zmax-page-size=4096 \
  -C link-arg=--no-eh-frame-hdr -Zunstable-options -Cpanic=immediate-abort" \
  cargo +$(NIGHTLY) build --release --locked -Zbuild-std=core,alloc -Zbuild-std-features=compiler-builtins-mem

nightly:
	test -d "$$(rustc +$(NIGHTLY) --print sysroot 2>/dev/null)/lib/rustlib/src" || \
	  rustup toolchain install $(NIGHTLY) --profile minimal --component rust-src --target riscv64imac-unknown-none-elf

build: nightly
	cd contracts/type && $(SMALL)
	cd contracts/guard && $(SMALL)
	sh scripts/no_ebreak.sh contracts/type/target/$(T)/badge-shard contracts/guard/target/$(T)/badge-guard

# The testnet form: scripts named by type id. Kept apart in target-upg.
build-upgradable: nightly
	cd contracts/type && $(SMALL) --features upgradable --target-dir target-upg
	cd contracts/guard && $(SMALL) --features upgradable --target-dir target-upg
	sh scripts/no_ebreak.sh contracts/type/target-upg/$(T)/badge-shard contracts/guard/target-upg/$(T)/badge-guard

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

.PHONY: nightly build build-upgradable test test-upgradable test-reference same
