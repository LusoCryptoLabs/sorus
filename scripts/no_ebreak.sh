#!/bin/sh
# Fails if a script holds an ebreak. CKB-VM goes past it as if nothing happened, so a panic compiled to one
# would not stop the script. The panics of the final form are illegal instructions, which do.
for f in "$@"; do
  code=$(riscv64-unknown-elf-objdump -d "$f") || exit 1
  case $code in *ebreak*) echo "$f holds an ebreak"; exit 1;; *ret*) ;; *) echo "$f: no code read"; exit 1;; esac
done
